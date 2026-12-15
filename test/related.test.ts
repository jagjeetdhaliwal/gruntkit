// What a page links to beside its own tool: the preset pages of that tool, and the other names it is known by
// (web/src/related.ts). The pre-built pages and the live ones both draw from these.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';
import { aliases } from '../src/aliases.ts';
import { placeOf } from '../src/taxonomy.ts';
import { tools } from '../src/tools.ts';
import { alsoCalled, copiesOf, notNamesOf, presetLinks, presetsOf, writtenAsName } from '../web/src/related.ts';

interface Page { id: string; name: string; description: string; keywords: readonly string[]; notNames?: readonly string[] }
// As on the site, a page is a tool or a browser app. The apps can only be loaded through Vite, as scripts/prerender.ts
// does; how a word is written is read from the names and intros of them all. A tool's page carries what its inputs
// rule out as a name for it, as the catalogue and the pre-built pages do.
const untaken = notNamesOf(tools);
const byId = new Map<string, Page>(tools.map((tool) => [tool.id, { id: tool.id, name: tool.name, description: tool.description, keywords: tool.keywords, ...(untaken.has(tool.id) ? { notNames: untaken.get(tool.id) } : {}) }]));
let server: ViteDevServer;
let pages: Page[] = [];
before(async () => {
  server = await createServer({ root: 'web', logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
  const { apps } = (await server.ssrLoadModule('/src/apps/index.ts')) as { apps: { id: string; name: string; description: string; keywords?: string[] }[] };
  for (const app of apps) byId.set(app.id, { id: app.id, name: app.name, description: app.description, keywords: app.keywords ?? [] });
  pages = [...byId.values()];
});
after(() => server?.close());

const find = (id: string) => byId.get(id);
const also = (id: string) => alsoCalled(byId.get(id)!, find);
/** A search word as the page's line would write it. */
const written = (id: string, keyword: string) => writtenAsName(keyword, byId.get(id)!, find);
const lower = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

test('a tool lists every preset page of its own, and each preset page lists the others', () => {
  // A preset page that is a copy of another (Alias.copyOf) is listed nowhere.
  const presets = aliases.filter((alias) => alias.preset && !alias.copyOf);
  assert.ok(presets.length > 250);
  const targets = [...new Set(aliases.map((alias) => alias.target))];
  // Every preset page is listed once, under its own tool or app, in the order of src/aliases.ts.
  assert.deepEqual(targets.flatMap((target) => presetsOf(target).map((alias) => alias.id)).sort(), presets.map((alias) => alias.id).sort());
  for (const target of targets) {
    assert.deepEqual(presetsOf(target).map((alias) => alias.id), presets.filter((alias) => alias.target === target).map((alias) => alias.id), target);
    // The section page lists presets under the tool's own entry, so the tool must have a place.
    if (presetsOf(target).length) assert.ok(placeOf(target), `${target} is in a section`);
  }
  // A page that is only another name for a tool sets no option and is no preset.
  assert.deepEqual(presetsOf('json-format').map((alias) => alias.id), ['json-sort-keys']);
  assert.ok(!presetsOf('text-stats').some((alias) => alias.id === 'word-counter'));
  assert.deepEqual(presetsOf('image-crop'), []);
  // A copy is another name for the page it copies, on that page's "Also called" line.
  assert.ok(!presetsOf('image-compress').some((alias) => alias.id === 'jpg-size-reducer'));
  assert.deepEqual(copiesOf('jpg-compress'), ['JPG Size Reducer']);
  assert.ok(also('matrix-calculator').includes('Determinant Calculator'));

  const weights = presetsOf('weight-converter').map((alias) => alias.id);
  assert.ok(weights.includes('lbs-to-kg') && weights.length >= 4);
  // The tool's page links them all with their own names; a preset page leaves itself out; so does any other page of the tool.
  assert.deepEqual(presetLinks('weight-converter', 'weight-converter').map((link) => link.id), weights);
  assert.deepEqual(presetLinks('lbs-to-kg', 'weight-converter').map((link) => link.id), weights.filter((id) => id !== 'lbs-to-kg'));
  assert.equal(presetLinks('weight-converter', 'weight-converter').find((link) => link.id === 'lbs-to-kg')!.name, 'lbs to kg Converter');
  assert.deepEqual(presetLinks('json-formatter', 'json-format'), [{ id: 'json-sort-keys', name: 'JSON Sort Keys' }]);
  // A browser app's presets are listed the same way.
  assert.ok(presetsOf('timer').some((alias) => alias.id === '5-minute-timer' && alias.app));
});

test('the other names of a tool: its alias names first, then the search words that read as a name', () => {
  // Pages that are only another name for the tool. A name the tool's own name already says is left out:
  // JSON Formatter is the tool's name now, and Word Counter and Character Counter are both in "Word and Character Counter".
  assert.deepEqual(also('json-format'), ['JSON Beautifier']);
  assert.deepEqual(also('image-compress'), ['Image Compressor', 'Photo Compressor']);
  assert.deepEqual(also('text-stats'), ['Line Counter']);
  // A search word ending in what the tool is, a conversion, and another verb with the words of the tool's names.
  assert.deepEqual(also('big-number-calculator'), ['Large Number Calculator', 'Exact Calculator']);
  assert.deepEqual(also('audio-joiner'), ['Join Audio', 'Merge Audio', 'MP3 Joiner']);
  // Written as the page writes it: JPEG and PNG have capitals there.
  assert.equal(also('image-to-png').at(-1), 'JPEG to PNG');
  assert.deepEqual(also('feet-inches-to-cm'), ['Height Converter', 'ft in to cm']);
  // A browser app has its line too.
  assert.deepEqual(also('timer'), ['Online Timer', 'Egg Timer']);
  // No more than six.
  for (const page of pages) assert.ok(alsoCalled(page, find).length <= 6, page.id);
});

test('a search word is written as a name, in the spelling the site\'s own names and intros use', () => {
  // Beside a real name (MSG to PDF Converter) a search word reads the same way.
  assert.deepEqual(also('eml-to-pdf'), ['MSG to PDF Converter', 'EML to PDF', 'Outlook to PDF']);
  assert.deepEqual(also('team-generator'), ['Random Group Generator', 'Split Groups', 'Group Maker']);
  assert.deepEqual(also('odt-to-docx'), ['ODT to Word Converter', 'LibreOffice to Word', 'OpenDocument to DOCX']);
  // As the names of the site's pages write a word: Excel and Word as words, XLSX and EML in capitals.
  assert.equal(written('json-to-excel', 'json array to excel'), 'JSON Array to Excel');
  assert.equal(written('json-to-excel', 'json to xlsx'), 'JSON to XLSX');
  assert.equal(written('image-crop', 'wav to mp4'), 'WAV to MP4');
  // As the page itself writes it, where that has a capital: vCard, iPhone, kW and Nm.
  assert.equal(written('csv-to-vcf', 'csv to vcard'), 'CSV to vCard');
  assert.equal(written('horsepower-torque', 'kw to nm'), 'kW to Nm');
  // Small words stay small between others, and have their capital in front or joined to another word.
  assert.equal(written('add-prefix-suffix', 'add text to each line'), 'Add Text to Each Line');
  assert.equal(written('pdf-split-in-half', 'cut page in half'), 'Cut Page in Half');
  assert.equal(written('docx-to-text', 'extract text from word'), 'Extract Text from Word');
  assert.equal(written('git-diff-viewer', 'side by side diff'), 'Side by Side Diff');
  assert.equal(written('image-crop', 'words per minute test'), 'Words per Minute Test');
  assert.equal(written('image-crop', 'to do list maker'), 'To Do List Maker');
  assert.equal(written('image-crop', 'pdf/a converter'), 'PDF/A Converter');
  // Units and pieces of code are in lower case wherever the names write them so, in front too.
  assert.equal(written('steps-to-distance', 'steps to km'), 'Steps to km');
  assert.equal(written('ruler', 'cm ruler'), 'cm Ruler');
  assert.equal(written('jq-playground', 'jq tester'), 'jq Tester');
  assert.equal(written('image-crop', 'kebab-case converter'), 'kebab-case Converter');
  assert.equal(written('image-crop', 'px to rem'), 'px to rem');
  assert.equal(written('blood-sugar-converter', 'mmol to mg/dl'), 'mmol to mg/dL');
  // But one name in lower case does not outweigh the same word with its capital elsewhere (Sentence case, docker run to Compose).
  assert.equal(written('image-crop', 'title case converter'), 'Title Case Converter');
  assert.equal(written('image-crop', 'docker file checker'), 'Docker File Checker');
  // A symbol is written as the page or the intros write it; a number keeps its unit, and marks are left alone.
  assert.equal(written('horsepower-torque', 'hp to torque'), 'hp to Torque');
  assert.equal(written('engine-displacement', 'engine cc calculator'), 'Engine cc Calculator');
  assert.equal(written('refresh-rate-test', '144hz test'), '144Hz Test');
  assert.equal(written('image-compress-to-size', 'compress to 50kb'), 'Compress to 50KB');
  assert.equal(written('video-to-vertical', '16:9 to 9:16'), '16:9 to 9:16');
  assert.equal(written('file-joiner', 'merge .001'), 'Merge .001');
  assert.equal(written('image-crop', '1080p video maker'), '1080p Video Maker');
  assert.equal(written('image-crop', 'e.g. test'), 'e.g. Test');
  // Abbreviations: from the intros (API), a file extension written there with its dot (.docx), letters with a
  // number, two letters, a symbol no page writes, and three letters alone on one side of a conversion.
  assert.equal(written('json-to-excel', 'api response to excel'), 'API Response to Excel');
  assert.equal(written('docx-to-text', 'docx to txt'), 'DOCX to TXT');
  assert.equal(written('gamepad-tester', 'ps5 controller test'), 'PS5 Controller Test');
  assert.equal(written('audio-metadata-editor', 'id3 tag editor'), 'ID3 Tag Editor');
  assert.equal(written('og-preview', 'og preview'), 'OG Preview');
  assert.equal(written('x509-decoder', 'ssl certificate decoder'), 'SSL Certificate Decoder');
  assert.equal(written('step-to-glb', 'igs to stl'), 'IGS to STL');
  assert.equal(written('image-crop', 'bug tracker'), 'Bug Tracker');
  assert.equal(written('image-crop', 'do not track checker'), 'Do Not Track Checker');
  assert.equal(written('climbing-grade-converter', 'v scale to font'), 'V Scale to Font');
  // FIT and STEP are file types in some names and plain words in most intros: the file type only on its own pages.
  assert.equal(written('square-image-no-crop', 'fit to square'), 'Fit to Square');
  assert.equal(written('drum-machine', 'step sequencer'), 'Step Sequencer');
  assert.equal(written('step-viewer', 'step file viewer'), 'STEP File Viewer');
  // A plural of what is written in capitals, and the few spellings no page shows.
  assert.equal(written('image-crop', 'merge pdfs'), 'Merge PDFs');
  assert.equal(written('image-crop', 'steps to miles'), 'Steps to Miles');
  assert.equal(written('uuid-decoder', 'guid decoder'), 'GUID Decoder');
  assert.equal(written('sql-insert-to-csv', 'mysqldump to csv'), 'mysqldump to CSV');

  // On every page: a name from a search word has no word left in lower case but a small word after the first,
  // or a word that some name or intro on the site writes in lower case just so (cm, jq, fps, hp).
  const texts = [...pages.flatMap((page) => [page.name, page.description]), ...aliases.map((alias) => alias.name)].join(' ');
  const seen = new Set(texts.split(/[^\p{L}\p{N}]+/u));
  const small = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'per', 'the', 'to', 'vs', 'with']);
  let fromSearchWords = 0;
  for (const page of pages) {
    const real = new Set(aliases.filter((alias) => alias.target === page.id).map((alias) => alias.name));
    for (const name of alsoCalled(page, find)) {
      if (real.has(name)) continue;
      fromSearchWords += 1;
      name.split(/\s+/).forEach((token, at) => {
        for (const word of token.split(/[^\p{L}\p{N}]+/u).filter((part) => /^\p{Ll}/u.test(part))) {
          assert.ok((at > 0 && small.has(word)) || seen.has(word) || word === 'mysqldump', `${page.id}: "${word}" in "${name}"`);
        }
      });
      // And it is spelt the same whoever asks: the line holds what writtenAsName gives for one of the page's search words.
      assert.ok(page.keywords.some((keyword) => writtenAsName(keyword, page, find) === name), `${page.id}: "${name}"`);
    }
  }
  assert.ok(fromSearchWords > 400, `${fromSearchWords} names from search words`);
});

test('a conversion the other way round is not another name for the tool', () => {
  // "spaces to tabs" under Tabs to Spaces Converter names another job; with nothing else to say there is no line.
  assert.deepEqual(also('tabs-to-spaces'), []);
  assert.deepEqual(also('pem-jwk-converter'), []);
  assert.deepEqual(also('csv-to-geojson'), []);
  assert.deepEqual(also('shapefile-to-geojson'), ['SHP to GeoJSON', 'GIS Converter']);
  // The name's own direction is found among its other words (Hours and Minutes to Decimal, not "decimal to hours").
  assert.deepEqual(also('hours-to-decimal'), ['Time to Decimal']);
  // A tool that is no one-way conversion keeps both ways: its name gives neither.
  assert.deepEqual(also('coordinate-converter').slice(0, 2), ['DMS to Decimal', 'Decimal to DMS']);
  assert.deepEqual(also('color-convert'), ['Color Converter', 'Hex to RGB Converter', 'RGB to Hex Converter', 'Hex to CMYK Converter']);

  // On every page: no name from a search word is the page's name, or one of its other names, turned round.
  const sides = (name: string) => {
    const words = lower(name).replace(/ (converter|calculator)$/, '').split(' to ');
    return words.length === 2 ? words as [string, string] : undefined;
  };
  for (const page of pages) {
    const real = aliases.filter((alias) => alias.target === page.id && !alias.preset).map((alias) => alias.name);
    const given = [page.name, ...real].map(sides).filter((pair) => pair !== undefined);
    for (const name of alsoCalled(page, find)) {
      const pair = real.includes(name) ? undefined : sides(name);
      if (pair) assert.ok(!given.some(([from, to]) => from === pair[1] && to === pair[0]), `${page.id}: "${name}"`);
    }
  }
});

test('what the name or intro already says, a subject, a question and the name of another page are left out', () => {
  // Subjects, features and file types are not names: crop, trim, aspect ratio, 16:9, square, cut.
  assert.deepEqual(also('image-crop'), []);
  assert.deepEqual(also('pdf-merge'), []);
  // An alias with only the title's words (Password Checker for Password Strength Checker) adds nothing, and a question is no name.
  assert.deepEqual(also('password-strength-checker'), ['Password Entropy Calculator', 'Password Strength Test']);
  // "fit to gpx" is the title again (FIT and TCX to GPX Converter); so is a search word that only adds "convert".
  assert.deepEqual(also('fit-to-gpx'), []);
  assert.ok(!also('docx-to-markdown').some((name) => /convert/.test(name)));
  // "remove pages" is in the intro ("Remove a page selection …"), plural or not.
  assert.deepEqual(also('pdf-delete-pages'), []);
  // "degrees to radians" and "radians to degrees" are preset pages of their own, linked from the page as presets.
  assert.deepEqual(also('angle-converter'), ['Deg to Rad']);
  // A purpose is not a conversion (minutes to read), and a screen reader is not a checker.
  assert.ok(!also('pdf-reading-time').includes('minutes to read'));
  assert.ok(!also('pdf-accessibility-check').includes('screen reader'));

  // No name on any page is another page's name or address, and none repeats the page's own or another on the line.
  const owner = new Map<string, string>();
  for (const page of pages) { owner.set(lower(page.name), page.id); owner.set(lower(page.id), page.id); }
  for (const alias of aliases) for (const text of [alias.name, alias.id]) owner.set(lower(text), alias.copyOf ?? (alias.preset ? alias.id : alias.target));
  let withNames = 0;
  for (const page of pages) {
    const names = alsoCalled(page, find);
    if (names.length) withNames += 1;
    assert.equal(new Set(names.map(lower)).size, names.length, `${page.id}: no name twice`);
    for (const name of names) {
      assert.equal(owner.get(lower(name)) ?? page.id, page.id, `${page.id}: "${name}" is the page ${owner.get(lower(name))}`);
      assert.notEqual(lower(name), lower(page.name), page.id);
      assert.ok(!` ${lower(`${page.name} . ${page.description}`)} `.includes(` ${lower(name)} `), `${page.id}: "${name}" is already on the page`);
      // A single search word is a subject, never a name; only an alias's name may be one word.
      if (!aliases.some((alias) => alias.target === page.id && alias.name === name)) assert.ok(name.trim().split(/\s+/).length >= 2, `${page.id}: "${name}"`);
    }
  }
  assert.ok(withNames > 400, `${withNames} tools and apps have other names`);
});

test('a name that claims what the tool does not do is left out, and stays a search word', () => {
  // The rule, on made-up tools. A conversion is judged when one word each side of "to" names a kind of file.
  const found = (params: Record<string, { type: string; accept?: readonly string[] }>, keywords: string[], description = '') =>
    notNamesOf([{ id: 'made-up', description, keywords, params }]).get('made-up') ?? [];
  // Only .docx is read: an old .doc is another file. Word and DOCX name the one it takes, with "convert" or "converter" or without.
  assert.deepEqual(found({ input: { type: 'file', accept: ['.docx'] } }, ['doc to pdf', 'docx to pdf', 'word to pdf', 'convert word to pdf', 'doc to pdf converter']), ['doc to pdf', 'doc to pdf converter']);
  // A workbook, a Word file and a PDF cannot be pasted into a text box; a CSV can, beside a file input for something else too.
  assert.deepEqual(found({ input: { type: 'text' } }, ['excel to pdf', 'xlsx to pdf', 'csv to pdf', 'pdf to docx'], 'Reads .csv text.'), ['excel to pdf', 'xlsx to pdf', 'pdf to docx']);
  assert.deepEqual(found({ template: { type: 'file', accept: ['.pdf'] }, data: { type: 'text' } }, ['csv to pdf', 'excel to pdf'], 'Reads .csv text.'), ['excel to pdf']);
  // Without a text box, a file the inputs do not list is not taken, text or not.
  assert.deepEqual(found({ input: { type: 'file', accept: ['.pdf'] } }, ['csv to pdf', 'pdf to docx'], 'Not .csv files.'), ['csv to pdf']);
  // "image/*" is the pictures the platform decodes, which leaves HEIC out; a MIME type names its own extension, and JPG is JPEG.
  assert.deepEqual(found({ input: { type: 'file', accept: ['image/*'] } }, ['jpg to pdf', 'webp to pdf', 'heic to pdf'], 'Not .heic or .webp.'), ['heic to pdf']);
  assert.deepEqual(found({ input: { type: 'file', accept: ['image/jpeg', 'image/svg+xml'] } }, ['jpg to pdf', 'svg to pdf', 'png to pdf'], 'Not .svg or .png.'), ['png to pdf']);
  // "audio/*" beside extensions means those extensions; alone it cannot be told, and neither can an input with no list.
  assert.deepEqual(found({ input: { type: 'file', accept: ['audio/*', '.mp3'] } }, ['mp3 to pdf', 'wav to pdf'], 'Not .wav.'), ['wav to pdf']);
  assert.deepEqual(found({ input: { type: 'file', accept: ['audio/*'] } }, ['wav to pdf'], 'Any sound, .wav too.'), []);
  assert.deepEqual(found({ input: { type: 'file' } }, ['doc to pdf', 'excel to pdf']), []);
  // Not judged: a side that names no kind of file (a map, a square), though "fit" is also a file type.
  assert.deepEqual(found({ input: { type: 'file', accept: ['.pdf'] } }, ['excel to map', 'fit to square', 'word to binary', 'pdf form to excel'], 'Not .fit files.'), []);

  // On the site: Word to PDF reads only .docx, and CSV to VCF and CSV to ICS take pasted text, so "doc to pdf",
  // "excel to vcf" and "excel to ics" find the page and are not what it is called.
  const keywords = (id: string) => tools.find((tool) => tool.id === id)!.keywords;
  assert.ok(keywords('docx-to-pdf').includes('doc to pdf'));
  assert.deepEqual(also('docx-to-pdf'), ['Word to PDF Converter']);
  assert.ok(keywords('csv-to-vcf').includes('excel to vcf') && !also('csv-to-vcf').some((name) => /excel/i.test(name)));
  assert.ok(keywords('csv-to-ics').includes('excel to ics') && !also('csv-to-ics').some((name) => /excel/i.test(name)));
  // The name of a page that is only another name is held to the same: PowerPoint to PDF reads .pptx, not .ppt.
  assert.deepEqual(untaken.get('pptx-to-pdf'), ['PPT to PDF Converter']);
  assert.deepEqual(also('pptx-to-pdf'), []);
  // What no input shows is listed by hand (NOT_NAMES in related.ts): a type checker writes no JavaScript, and a
  // clock with one plain face is no flip clock. The words still find the page.
  assert.ok(keywords('typescript-check').includes('typescript compiler'));
  assert.deepEqual(also('typescript-check'), []);
  assert.deepEqual(also('fullscreen-clock'), ['Big Clock', 'Desk Clock', 'Digital Clock', 'Online Clock']);
  assert.ok(byId.get('fullscreen-clock')!.keywords.includes('flip clock'));

  // On every tool's page, read from its inputs and not from the rule: a name that starts from an Office file or a
  // PDF is on a tool with a file input that lists such a file (or lists nothing, and takes any).
  const office: Record<string, string[]> = {
    excel: ['.xlsx', '.xls'], xlsx: ['.xlsx'], xls: ['.xls'], word: ['.docx', '.doc'], docx: ['.docx'], doc: ['.doc'],
    powerpoint: ['.pptx', '.ppt'], pptx: ['.pptx'], ppt: ['.ppt'], pdf: ['.pdf'],
  };
  let checked = 0;
  for (const tool of tools) {
    const lists = Object.values(tool.params).filter((param) => param.type === 'file').map((param) => param.accept);
    for (const name of also(tool.id)) {
      const from = /^(?:convert )?(\S+) to /.exec(name.toLowerCase())?.[1];
      const files = from === undefined ? undefined : office[from];
      if (!files) continue;
      checked += 1;
      assert.ok(lists.some((list) => !list || list.some((entry) => entry === '*' || files.includes(entry.toLowerCase()))), `${tool.id}: "${name}", and no file input takes ${files.join(' or ')}`);
    }
  }
  assert.ok(checked > 20, `${checked} names that start from an Office file or a PDF`);

  // "X to Excel" is how people ask for a table they can open in Excel. Where the tool writes CSV and no workbook,
  // the name may stand only if the page's own name or intro says CSV.
  let toExcel = 0;
  for (const page of pages) {
    for (const name of alsoCalled(page, find)) {
      if (!/ to (excel|xlsx|xls)$/i.test(name)) continue;
      toExcel += 1;
      assert.ok(/\b(csv|xlsx|excel)\b/i.test(`${page.name} ${page.description}`), `${page.id}: "${name}", and the page says neither Excel nor CSV`);
    }
  }
  assert.ok(toExcel > 5, `${toExcel} names that end in Excel`);
});
