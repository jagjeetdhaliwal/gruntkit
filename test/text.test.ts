import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool, ToolError } from '../src/index.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => runTool(getTool(id)!, args);
const text = async (id: string, input: string, args: Record<string, unknown> = {}) => (await call(id, { input, ...args })).text;
const data = async (id: string, input: string, args: Record<string, unknown> = {}) => (await call(id, { input, ...args })).data as Record<string, any>;

test('case style tools', async () => {
  const input = 'helloWorld fooBar XMLParser';
  assert.equal(await text('camel-case', input), 'helloWorldFooBarXmlParser');
  assert.equal(await text('pascal-case', input), 'HelloWorldFooBarXmlParser');
  assert.equal(await text('snake-case', input), 'hello_world_foo_bar_xml_parser');
  assert.equal(await text('constant-case', input), 'HELLO_WORLD_FOO_BAR_XML_PARSER');
  assert.equal(await text('title-case', 'the quick_brown fox'), 'The Quick_Brown Fox');
  assert.equal(await text('title-case', 'quick_brownFox'), 'Quick Brown Fox');
  assert.equal(await text('dot-case', input), 'hello.world.foo.bar.xml.parser');
  assert.equal(await text('path-case', 'Some Folder-name'), 'some/folder/name');
  assert.equal(await text('sentence-case', 'someVariable_name'), 'Some variable name');
  assert.equal(await text('uppercase', 'Straße 1!'), 'STRASSE 1!');
  assert.equal(await text('lowercase', 'ÀB c!'), 'àb c!');
  assert.equal(await text('dot-case', '!!!'), '');
});

test('title and sentence case keep prose as written; identifier styles convert a list line by line', async () => {
  // Reported in the by-hand review: prose was split like an identifier, losing apostrophes, punctuation and lines.
  assert.equal(await text('title-case', "don't stop: a café review\nchapter two"), "Don't Stop: A Café Review\nChapter Two");
  assert.equal(await text('title-case', 'HELLO WORLD'), 'Hello World');
  assert.equal(await text('title-case', 'my iPhone and NASA'), 'My IPhone And NASA');
  assert.equal(await text('sentence-case', "HELLO THERE. HOW ARE YOU? i'm fine, ši."), "Hello there. How are you? I'm fine, ši.");
  assert.equal(await text('camel-case', 'first name\nlast name\n\nemail'), 'firstName\nlastName\n\nemail');
  assert.equal(await text('slugify', 'Ærøskøbing Straße Łódź ÆRØ'), 'aeroskobing-strasse-lodz-aero');
});

test('case tools drop only Latin-style accents and return NFC', async () => {
  // Kana voicing marks, Devanagari vowel signs and Hangul are part of their letters.
  assert.equal(await text('snake-case', 'がっこう パソコン'), 'がっこう_パソコン');
  assert.equal(await text('slugify', 'हिन्दी भाषा'), 'हिन्दी-भाषा');
  assert.equal(await text('dot-case', '한국어 사전'), '한국어.사전');
  assert.equal(await text('camel-case', 'Café Ελλάδα Ёлка'), 'cafeΕλλαδαЕлка');
  assert.equal(await text('title-case', '𐐨𐐯 word'), '𐐀𐐯 Word');
  assert.equal(await text('sentence-case', 'I ❤\ufe0f code'), 'I ❤\ufe0f code');
  // Linear on a long run of capitals.
  const started = performance.now();
  assert.equal((await text('camel-case', 'A'.repeat(200_000))).length, 200_000);
  assert.ok(performance.now() - started < 2000);
});

test('fancy text maps to the right code points and back', async () => {
  assert.equal(await text('bold-text-generator', 'Ab1'), '\u{1D400}\u{1D41B}\u{1D7CF}');
  // h is the one italic letter outside the mathematical block (Planck constant).
  assert.equal(await text('italic-text-generator', 'hi'), 'ℎ\u{1D456}');
  assert.equal(await text('cursive-text-generator', 'Be'), 'ℬℯ');
  assert.equal(await text('cursive-text-generator', 'Az'), '\u{1D49C}\u{1D4CF}');
  assert.equal(await text('bubble-text', 'Az09'), 'Ⓐⓩ⓪⑨');
  assert.equal(await text('small-caps-text', 'Hax'), 'Hᴀx');
  assert.equal(await text('strikethrough-text', 'ab'), 'a̶b̶');
  assert.equal(await text('upside-down-text', 'hello'), 'ollǝɥ');
  assert.equal(await text('fancy-text-generator', 'A', { style: 'fullwidth' }), 'Ａ');
  assert.equal(await text('fancy-text-generator', 'C', { style: 'double-struck' }), 'ℂ');
  assert.equal(await text('fancy-text-generator', 'Z', { style: 'monospace' }), '\u{1D689}');

  const sample = 'The quick brown fox, 0123456789!';
  const all = await data('fancy-text-generator', sample);
  for (const [style, styled] of Object.entries(all)) {
    if (style === 'upside-down') continue;
    const expected = style === 'small-caps' ? 'The quick brown fox, 0123456789!' : sample;
    assert.equal(await text('fancy-to-plain-text', styled as string), expected, style);
  }
  await assert.rejects(call('fancy-text-generator', { input: 'a\nb' }), ToolError);
  await assert.rejects(call('fancy-text-generator', { input: 'a', style: 'comic' }), ToolError);
});

test('find-replace', async () => {
  assert.equal(await text('find-replace', 'a.b axb', { find: 'a.b', replace: '$1' }), '$1 axb');
  assert.equal(await text('find-replace', '2024-01-15', { find: '(\\d+)-(\\d+)-(\\d+)', replace: '$3/$2/$1', regex: true }), '15/01/2024');
  assert.equal(await text('find-replace', 'cat concat Cat', { find: 'cat', replace: 'dog', wholeWord: true, caseSensitive: false }), 'dog concat dog');
  assert.deepEqual(await call('find-replace', { input: 'aaa', find: 'a', replace: 'b', firstOnly: true }), { text: 'baa', data: { replacements: 1 } });
  assert.deepEqual(await call('find-replace', { input: 'a\nb', find: '^', replace: '> ', regex: true }), { text: '> a\n> b', data: { replacements: 2 } });
  assert.equal((await data('find-replace', 'abc', { find: 'x' })).replacements, 0);
  await assert.rejects(call('find-replace', { input: 'x', find: '(', regex: true }), ToolError);
  await assert.rejects(call('find-replace', { input: 'x', find: '' }), ToolError);
});

test('line-numbers adds and removes', async () => {
  assert.equal(await text('line-numbers', 'a\nb'), '1. a\n2. b');
  assert.equal(await text('line-numbers', 'a\n\nb\n', { start: 9, pad: 'zero', skipBlank: true, separator: ': ' }), '09: a\n\n10: b\n');
  assert.equal(await text('line-numbers', 'a\r\nb', { step: 10, pad: 'space' }), ' 1. a\r\n11. b');
  assert.equal(await text('line-numbers', '  1. a\n2) b\n3: c\nplain', { mode: 'remove' }), 'a\nb\nc\nplain');
  await assert.rejects(call('line-numbers', { input: 'a', start: 1.5 }), ToolError);
});

test('whitespace-visualizer marks and counts', async () => {
  const result = await call('whitespace-visualizer', { input: 'a \tb c\r\nd​ \ne' });
  assert.equal(result.text, 'a·→b⍽c␍␊\nd<U+200B>·␊\ne');
  assert.deepEqual(result.data, { spaces: 2, tabs: 1, noBreakSpaces: 1, lf: 1, crlf: 1, cr: 0, other: 1, linesWithTrailingWhitespace: 1 });
});

test('lorem-ipsum is deterministic and sized as asked', async () => {
  const first = (await call('lorem-ipsum', { count: 2 })).text;
  assert.equal(first, (await call('lorem-ipsum', { count: 2 })).text);
  assert.notEqual(first, (await call('lorem-ipsum', { count: 2, seed: 2 })).text);
  assert.equal(first.split('\n\n').length, 2);
  assert.ok(first.startsWith('Lorem ipsum dolor sit amet consectetur adipiscing elit. '));
  assert.equal((await call('lorem-ipsum', { count: 5, unit: 'words' })).text, 'Lorem ipsum dolor sit amet.');
  assert.equal((await call('lorem-ipsum', { count: 40, unit: 'words', startWithLorem: false })).text.split(' ').length, 40);
  assert.equal((await call('lorem-ipsum', { count: 7, unit: 'sentences' })).text.match(/\./g)!.length, 7);
  await assert.rejects(call('lorem-ipsum', { count: 0 }), ToolError);
});

test('markdown-to-html follows CommonMark for its subset', async () => {
  const cases: [string, string][] = [
    ['*foo bar*', '<p><em>foo bar</em></p>'],
    ['a * foo bar*', '<p>a * foo bar*</p>'],
    ['foo_bar_ and snake_case_word', '<p>foo_bar_ and snake_case_word</p>'],
    ['***strong emph***', '<p><em><strong>strong emph</strong></em></p>'],
    ['*foo**bar**baz*', '<p><em>foo<strong>bar</strong>baz</em></p>'],
    ['*foo**bar*', '<p><em>foo**bar</em></p>'],
    ['*(**foo**)*', '<p><em>(<strong>foo</strong>)</em></p>'],
    ['**foo*', '<p>*<em>foo</em></p>'],
    ['*[bar*](/url)', '<p>*<a href="/url">bar*</a></p>'],
    ['[link](/uri "title")', '<p><a href="/uri" title="title">link</a></p>'],
    ['[link](</my uri>)', '<p><a href="/my%20uri">link</a></p>'],
    ['[link](foo(and(bar)))', '<p><a href="foo(and(bar))">link</a></p>'],
    ['[foo [bar](/uri)](/uri)', '<p>[foo <a href="/uri">bar</a>](/uri)</p>'],
    ['![foo *bar*](/url "t")', '<p><img src="/url" alt="foo bar" title="t" /></p>'],
    ['[foo][BaR]\n\n[bar]: /url "title"', '<p><a href="/url" title="title">foo</a></p>'],
    ['[foo][bar][baz]\n\n[baz]: /url1\n[foo]: /url2', '<p>[foo]<a href="/url1">bar</a></p>'],
    ['`` foo ` bar ``', '<p><code>foo ` bar</code></p>'],
    ['*foo`*`', '<p>*foo<code>*</code></p>'],
    ['<http://foo.bar.baz>', '<p><a href="http://foo.bar.baz">http://foo.bar.baz</a></p>'],
    ['foo  \nbar\\\nbaz\nqux', '<p>foo<br />\nbar<br />\nbaz\nqux</p>'],
    ['\\*not emphasized\\*', '<p>*not emphasized*</p>'],
    ['# foo\n## foo ##\n#5 bolt', '<h1>foo</h1>\n<h2>foo</h2>\n<p>#5 bolt</p>'],
    ['Foo *bar*\n=========\n\nFoo\nbar\n---\nbaz', '<h1>Foo <em>bar</em></h1>\n<h2>Foo\nbar</h2>\n<p>baz</p>'],
    ['- foo\n***\n- bar', '<ul>\n<li>foo</li>\n</ul>\n<hr />\n<ul>\n<li>bar</li>\n</ul>'],
    ['    a simple\n      indented code block', '<pre><code>a simple\n  indented code block\n</code></pre>'],
    ['```ruby\ndef foo(x)\n  return 3\nend\n```', '<pre><code class="language-ruby">def foo(x)\n  return 3\nend\n</code></pre>'],
    ['````\naaa\n```\n``````', '<pre><code>aaa\n```\n</code></pre>'],
    ['> # Foo\n> bar\nbaz', '<blockquote>\n<h1>Foo</h1>\n<p>bar\nbaz</p>\n</blockquote>'],
    ['> foo\n---', '<blockquote>\n<p>foo</p>\n</blockquote>\n<hr />'],
    ['> - foo\n- bar', '<blockquote>\n<ul>\n<li>foo</li>\n</ul>\n</blockquote>\n<ul>\n<li>bar</li>\n</ul>'],
    ['1.  A paragraph\n    with two lines.\n\n        indented code\n\n    > A block quote.',
      '<ol>\n<li>\n<p>A paragraph\nwith two lines.</p>\n<pre><code>indented code\n</code></pre>\n<blockquote>\n<p>A block quote.</p>\n</blockquote>\n</li>\n</ol>'],
    ['- one\n\n two', '<ul>\n<li>one</li>\n</ul>\n<p>two</p>'],
    ['123456789. ok\n\n1234567890. not ok', '<ol start="123456789">\n<li>ok</li>\n</ol>\n<p>1234567890. not ok</p>'],
    ['- foo\n-\n- bar', '<ul>\n<li>foo</li>\n<li></li>\n<li>bar</li>\n</ul>'],
    ['- foo\n  - bar\n    - baz', '<ul>\n<li>foo\n<ul>\n<li>bar\n<ul>\n<li>baz</li>\n</ul>\n</li>\n</ul>\n</li>\n</ul>'],
    ['- foo\n- bar\n+ baz', '<ul>\n<li>foo</li>\n<li>bar</li>\n</ul>\n<ul>\n<li>baz</li>\n</ul>'],
    ['The number of windows in my house is\n14.  The number of doors is 6.', '<p>The number of windows in my house is\n14.  The number of doors is 6.</p>'],
    ['- a\n- b\n\n- c', '<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n</li>\n<li>\n<p>c</p>\n</li>\n</ul>'],
    ['- a\n  - b\n\n    c\n- d', '<ul>\n<li>a\n<ul>\n<li>\n<p>b</p>\n<p>c</p>\n</li>\n</ul>\n</li>\n<li>d</li>\n</ul>'],
    ['* a\n  > b\n  >\n* c', '<ul>\n<li>a\n<blockquote>\n<p>b</p>\n</blockquote>\n</li>\n<li>c</li>\n</ul>'],
  ];
  for (const [markdown, html] of cases) assert.equal(await text('markdown-to-html', markdown), html, markdown);
});

test('markdown-to-html: GFM extras and safety', async () => {
  assert.equal(
    await text('markdown-to-html', '| foo | bar |\n| --- | :-: |\n| baz | `a\\|b` |'),
    '<table>\n<thead>\n<tr>\n<th>foo</th>\n<th align="center">bar</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>baz</td>\n<td align="center"><code>a|b</code></td>\n</tr>\n</tbody>\n</table>',
  );
  assert.equal(await text('markdown-to-html', '~~Hi~~ there'), '<p><del>Hi</del> there</p>');
  assert.equal(await text('markdown-to-html', '~~Hi~~', { gfm: false }), '<p>~~Hi~~</p>');
  assert.equal(await text('markdown-to-html', 'a | b\n--- | ---', { gfm: false }), '<p>a | b\n--- | ---</p>');
  // Raw HTML is escaped, never passed through.
  assert.equal(
    await text('markdown-to-html', '<script>alert(1)</script> <img src=x onerror=alert(1)>'),
    '<p>&lt;script&gt;alert(1)&lt;/script&gt; &lt;img src=x onerror=alert(1)&gt;</p>',
  );
  assert.equal(await text('markdown-to-html', '<div>\n*x*\n</div>'), '<p>&lt;div&gt;\n<em>x</em>\n&lt;/div&gt;</p>');
  for (const url of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java&#115;cript:alert(1)', 'data:text/html,x', 'vbscript:x']) {
    assert.equal(await text('markdown-to-html', `[x](${url})`), '<p><a href="">x</a></p>', url);
  }
  assert.equal(await text('markdown-to-html', '<javascript:alert(1)>'), '<p>&lt;javascript:alert(1)&gt;</p>');
  assert.equal(await text('markdown-to-html', '[x](/a "t\\"><b>")'), '<p><a href="/a" title="t&quot;&gt;&lt;b&gt;">x</a></p>');
  assert.equal(await text('markdown-to-html', '![a"b](/i.png)'), '<p><img src="/i.png" alt="a&quot;b" /></p>');
  assert.equal(await text('markdown-to-html', '```"><b>\nx\n```'), '<pre><code class="language-&quot;&gt;&lt;b&gt;">x\n</code></pre>');
  assert.equal(await text('markdown-to-html', '&copy; & AT&T <'), '<p>&copy; &amp; AT&amp;T &lt;</p>');
  await assert.rejects(call('markdown-to-html', { input: `${'> '.repeat(500)}x` }), ToolError);
});

test('html-to-markdown', async () => {
  assert.equal(await text('html-to-markdown', '<h2>T</h2><p>Hello <a href="http://x.y" title="t">w</a><br>next</p>'), '## T\n\nHello [w](http://x.y "t")\\\nnext');
  assert.equal(await text('html-to-markdown', '<p>a <b> bold </b><i>it</i> <code>x`y</code> <del>d</del></p>'), 'a **bold** *it* ``x`y`` ~~d~~');
  assert.equal(await text('html-to-markdown', '<ul><li>a<li>b<ul><li>c</ul></ul><ul><li>z</li></ul>'), '- a\n- b\n  - c\n\n* z');
  assert.equal(await text('html-to-markdown', '<ol start="3"><li><p>p1</p><p>p2</p></li><li>x</li></ol>'), '3. p1\n\n   p2\n\n4. x');
  assert.equal(await text('html-to-markdown', '<pre><code class="language-py">\nx = 1 &lt; 2\n</code></pre>'), '```py\nx = 1 < 2\n```');
  assert.equal(await text('html-to-markdown', '<blockquote><p>q</p><p>r</p></blockquote><hr>'), '> q\n>\n> r\n\n---');
  assert.equal(await text('html-to-markdown', '<table><tr><th>h</th><th align=right>r</th></tr><tr><td>a|b</td><td>2</td></tr></table>'), '| h | r |\n| --- | ---: |\n| a\\|b | 2 |');
  assert.equal(await text('html-to-markdown', '<img src="a b.png" alt="x">'), '![x](<a b.png>)');
  // Text that would read as Markdown is escaped; scripts and styles are dropped.
  assert.equal(await text('html-to-markdown', '<p>1. x *y* _z_ [a] &lt;b&gt; # c</p><script>bad()</script><style>p{}</style>'), '1\\. x \\*y\\* \\_z\\_ \\[a\\] \\<b\\> # c');
  assert.equal(await text('html-to-markdown', '<p># h</p><p>- i</p><p>---</p>'), '\\# h\n\n\\- i\n\n\\---');
  assert.equal(await text('html-to-markdown', '<p>Fish &amp; chips &copy; &amp;copy; &alpha;</p>'), 'Fish & chips © &amp;copy; &alpha;');
  assert.equal(await text('html-to-markdown', '<p>Wow!<a href="/x">y</a></p>'), 'Wow\\![y](/x)');
});

test('markdown survives a trip through HTML and back', async () => {
  const markdown = [
    '# Title *here*', 'Para with **bold**, *em*, ~~del~~, `code | x`, [link](http://a.b/c?d=1&e=2 "ti\\"tle") and ![img](/i.png "t").',
    'Line\\\nbreak, 5 \\* 3, a\\_b, \\<tag\\> &amp;copy; \\[x\\]', '1\\. not a list', '\\# not a heading', '- one\n- two\n  - nested **b**\n- three', '1. a\n2. b', '5) five\n6) six',
    '- loose\n\n  para2\n\n  ````js\n  code ``` here\n    indented\n  ````\n\n- next', '> quote\n>\n> - in quote\n>\n> > nested', '---',
    '| a | b |\n| :--- | ---: |\n| 1 | x\\|y |', '```\nplain <b>\n```', '## Setext',
  ].join('\n\n');
  const html = await text('markdown-to-html', markdown);
  const back = await text('html-to-markdown', html);
  assert.equal(back, markdown);
  assert.equal(await text('markdown-to-html', back), html);
});

test('markdown-toc and markdown-link-extractor', async () => {
  const doc = '# Title\n\n## Hello, World!\n\n```\n# not a heading\n```\n\n### `code` & *stuff*\n\n## Hello, World!\n\nSetext\n---\n';
  assert.equal(
    await text('markdown-toc', doc),
    '- [Title](#title)\n  - [Hello, World!](#hello-world)\n    - [code & stuff](#code--stuff)\n  - [Hello, World!](#hello-world-1)\n  - [Setext](#setext)',
  );
  assert.equal(await text('markdown-toc', doc, { minLevel: 3, links: false }), '- code & stuff');
  assert.equal(await text('markdown-toc', 'no headings'), '');
  // GitHub's slugger: a numbered anchor counts as taken; a deep first heading is not a code block.
  assert.equal(await text('markdown-toc', '# Intro\n# Intro\n# Intro-1'), '- [Intro](#intro)\n- [Intro](#intro-1)\n- [Intro-1](#intro-1-1)');
  assert.equal(await text('markdown-toc', '### Deep first\n# Top\n### Skipped a level', { links: false }), '- Deep first\n- Top\n  - Skipped a level');
  await assert.rejects(call('markdown-toc', { input: doc, minLevel: 4, maxLevel: 2 }), ToolError);

  const links = await call('markdown-link-extractor', {
    input: '[a](http://a.com "T") ![img](i.png) <https://auto.link> `[no](x)` [ref][r]\n\n[r]: /ref/url\n\n```\n[code](x)\n```',
  });
  assert.equal(links.text, 'link\thttp://a.com\ta\nimage\ti.png\timg\nautolink\thttps://auto.link\thttps://auto.link\nlink\t/ref/url\tref');
  assert.deepEqual((links.data as any).links[0], { kind: 'link', text: 'a', url: 'http://a.com', title: 'T' });
  assert.equal(await text('markdown-link-extractor', '[a](x) ![b](y)', { kind: 'images' }), 'image\ty\tb');
});

test('text-analyzer and the focused counters', async () => {
  const sample = 'Hello world. This is Dr. Smith! Pi is 3.14, ok?\n\nSecond para here';
  const stats = await data('text-analyzer', sample);
  assert.equal(stats.characters, 65);
  assert.equal(stats.words, 13);
  assert.equal(stats.uniqueWords, 12);
  assert.equal(stats.sentences, 5);
  assert.equal(stats.paragraphs, 2);
  assert.equal(stats.lines, 3);
  assert.equal(stats.longestWord, 'Second');
  assert.equal(stats.readingSeconds, 4); // ceil(13 / 200 * 60)
  assert.equal(await text('sentence-counter', 'Hi. "Really?" she said... Yes'), '4');
  assert.equal(await text('sentence-counter', ''), '0');
  assert.equal(await text('paragraph-counter', 'a\n\n\nb\n \nc\nd'), '3');
  assert.deepEqual(await data('reading-time', 'word '.repeat(400)), { words: 400, wordsPerMinute: 200, readingSeconds: 120, speakingWordsPerMinute: 130, speakingSeconds: 185 });
  assert.equal(await text('reading-time', 'word '.repeat(100), { wordsPerMinute: 100, speakingWordsPerMinute: 50 }), 'reading: 1 min 0 s (100 words at 100 wpm)\nspeaking: 2 min 0 s (at 50 wpm)');
  assert.equal((await data('text-analyzer', '👨‍👩‍👧')).characters, 5);
  await assert.rejects(call('reading-time', { input: 'x', wordsPerMinute: 0 }), ToolError);
});

test('line tools', async () => {
  assert.equal(await text('remove-duplicate-lines', 'b\nA\nb\n a\nB\n'), 'b\nA\n a\nB\n');
  assert.deepEqual(await call('remove-duplicate-lines', { input: 'b\nA\nb\n a\nB', caseSensitive: false, ignoreWhitespace: true }), { text: 'b\nA', data: { removed: 3, lines: 2 } });
  assert.equal(await text('remove-empty-lines', 'a\n\n  \nb\r\n'), 'a\nb\n');
  assert.equal(await text('remove-extra-spaces', 'a    b\t\tc\n d'), 'a b c\n d');
  assert.equal(await text('trim-whitespace', '  a  \r\n\tb\t\r\n'), 'a\r\nb\r\n');
  assert.equal(await text('reverse-lines', 'a\nb\nc\n'), 'c\nb\na\n');
  assert.equal(await text('smart-quotes', '“Hi” ‘there’ it’s „x‟'), '"Hi" \'there\' it\'s "x"');
  const shuffled = await text('shuffle-lines', 'a\nb\nc\nd\ne\n');
  assert.ok(shuffled.endsWith('\n'));
  assert.deepEqual(shuffled.trimEnd().split('\n').sort(), ['a', 'b', 'c', 'd', 'e']);
});

test('sort-lines orders', async () => {
  assert.equal(await text('sort-lines', 'b\nC\na'), 'a\nb\nC');
  assert.equal(await text('sort-lines', 'b\nC\na', { caseSensitive: true }), 'a\nb\nC');
  assert.equal(await text('sort-lines', 'b\nC\na', { by: 'alphabetical', caseSensitive: true }), 'C\na\nb');
  assert.equal(await text('sort-lines', 'Zebra\nápple\nÉclair\napple'), 'apple\nápple\nÉclair\nZebra');
  assert.equal(await text('sort-lines', '1,000\n5\n20', { by: 'numeric' }), '5\n20\n1,000');
  assert.equal(await text('sort-lines', 'item10\nitem2\nItem1\nitem02', { by: 'natural' }), 'Item1\nitem2\nitem02\nitem10');
  assert.equal(await text('sort-lines', 'ccc\na\nbb\nzz', { by: 'length' }), 'a\nbb\nzz\nccc');
  assert.equal(await text('sort-lines', '10\n9\nabc\n-1.5\n1e3', { by: 'numeric' }), '-1.5\n9\n10\n1e3\nabc');
  assert.equal(await text('sort-lines', '10\n9\n-1.5', { by: 'numeric', descending: true }), '10\n9\n-1.5');
  // Code point order, not UTF-16 order: U+FF5E sorts before U+1F600.
  assert.equal(await text('sort-lines', '\u{1F600}\n～', { by: 'alphabetical', caseSensitive: true }), '～\n\u{1F600}');
  await assert.rejects(call('sort-lines', { input: 'a', by: 'random' }), ToolError);
});

test('strip-html-tags and text-cleaner', async () => {
  assert.equal(
    await text('strip-html-tags', '<p>Hello <b>world</b> &amp; co&#33; &#x41;&#128;</p><script>x</script><!-- c --><ul><li>a</li><li>b &lt;c&gt;</li></ul>'),
    'Hello world & co! A€\n\na\nb <c>',
  );
  assert.equal(await text('strip-html-tags', '<pre>  x\n    y</pre>a<br>b &eacute;&mdash;&unknown;'), '  x\n    y\n\na\nb é—&unknown;');
  assert.equal(await text('strip-html-tags', '1 < 2 and 3 > 2'), '1 < 2 and 3 > 2');
  assert.equal(await text('text-cleaner', '  Hello   “world”​ \n\n\n\n  next line  \n'), 'Hello “world”\n\nnext line\n');
  assert.equal(await text('text-cleaner', '<p><b>a</b></p><p>‘b’</p><p>a</p>', { stripHtml: true, straightQuotes: true, removeEmptyLines: true, removeDuplicateLines: true }), "a\n'b'");
  // Removing a repeated last line must not leave a blank line at the end.
  assert.equal(await text('text-cleaner', 'x\n\nx\n', { removeDuplicateLines: true }), 'x\n');
});

test('extractors', async () => {
  const sample = 'Mail bob.smith+x@mail.example.co.uk, or (a@b.io). See https://ex.com/a_(b)?q=1, www.foo.org/x. and (http://x.y/z). '
    + '#Tag1 #2024 x#no #日本 @alice @bob.c. me@host.com +1 (555) 123-4567 or 555.123.4567, 12345. Costs -3.5 and 1,234,567.89';
  assert.equal(await text('extract-emails', sample), 'bob.smith+x@mail.example.co.uk\na@b.io\nme@host.com');
  assert.equal(await text('extract-urls', sample), 'https://ex.com/a_(b)?q=1\nwww.foo.org/x\nhttp://x.y/z');
  assert.equal(await text('extract-hashtags', sample), '#Tag1\n#日本');
  assert.equal(await text('extract-mentions', sample), '@alice\n@bob.c');
  // +1 555-123-4567 is the right shape but not an allocated number, so the phone extractor skips it.
  assert.equal(await text('extract-phone-numbers', sample), '');
  assert.equal(await text('extract-phone-numbers', sample.replace('555) 123', '212) 555')), '+12125554567');
  assert.deepEqual((await data('extract-numbers', 'Costs -3.5 and 1,234,567.89, x-2, v10')).values, [-3.5, 1, 234, 567.89, 2, 10]);
  assert.deepEqual((await data('extract-numbers', 'Costs -3.5 and 1,234,567.89', { thousands: true })).values, [-3.5, 1234567.89]);
  assert.deepEqual(await call('extract-emails', { input: 'a@b.io A@b.io a@b.io', unique: false }), { text: 'a@b.io\nA@b.io\na@b.io', data: { count: 3, matches: ['a@b.io', 'A@b.io', 'a@b.io'] } });
  assert.equal(await text('extract-urls', 'none here'), '');
  // Internationalised addresses whole (never "rg@example.de"); ASCII ones inside unspaced Japanese text alone.
  assert.equal(await text('extract-emails', 'Mail jörg@exämple.de or राम@उदाहरण.भारत; お問い合わせはinfo@example.comまで'), 'jörg@exämple.de\nराम@उदाहरण.भारत\ninfo@example.com');
  assert.equal(await text('extract-urls', "Type https:// then. See https://example.com/O'Brien/page and 'https://x.com/a'."), "https://example.com/O'Brien/page\nhttps://x.com/a");
  assert.equal(await text('extract-hashtags', '#हिन्दी #cafe\u0301 https://example.com/#top x.com/page#a'), '#हिन्दी\n#cafe\u0301');
  assert.equal(await text('extract-mentions', '@über @日本 @José jörg@example.de'), '@über\n@日本\n@José');
});

test('word tools keep combining marks (Indic scripts) and count in NFC', async () => {
  assert.equal(await text('word-frequency', 'हिन्दी हिन्दी भाषा'), 'हिन्दी\t2\t66.67%\nभाषा\t1\t33.33%');
  assert.equal((await data('word-frequency', 'café cafe\u0301')).uniqueWords, 1);
  assert.deepEqual((await data('duplicate-word-finder', 'यह किताब किताब है')).found, [{ word: 'किताब', line: 1, repeats: 2 }]);
  assert.equal(await text('repeated-phrase-finder', 'मेरा नाम राम है. मेरा नाम राम है.'), '2x मेरा नाम राम है');
  const analysed = await data('text-analyzer', 'मैं हिन्दी बोलता café cafe\u0301');
  assert.equal(analysed.longestWord, 'हिन्दी');
  assert.equal(analysed.uniqueWords, 4);
  // A ZWNJ inside a Persian word does not split it.
  assert.equal(await text('word-frequency', 'می\u200cخواهم'), 'می\u200cخواهم\t1\t100%');
});

test('zero-width joiners are removed only where they join nothing', async () => {
  const family = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}';
  const kssa = '\u0915\u094d\u200d\u0937';
  const persian = '\u0645\u06cc\u200c\u062e\u0648';
  assert.equal(await text('text-cleaner', `a\u200db\u200c c\u200b ${family} ${kssa} ${persian}`), `ab c ${family} ${kssa} ${persian}`);
  assert.equal(await text('remove-emojis', `${kssa} ${persian} \u{1F600} x\u200d`), `${kssa} ${persian} x`);
});

test('mojibake-fixer repairs only when the result is more plausible', async () => {
  // Correct text whose letters happen to form valid UTF-8 when read as Windows-1252 stays as it is.
  for (const correct of ['The sign said “RÉSUMÉ” in capitals.', 'She wrote “café…” and left.', 'Dijo “sí–” y “ÄRGER”.']) {
    assert.deepEqual(await call('mojibake-fixer', { input: correct }), { text: correct, data: { changed: false, rounds: 0, note: 'No mojibake pattern found; the text is unchanged' } });
  }
  assert.equal(await text('mojibake-fixer', 'æ—¥æœ¬èªž ÐŸÑ€Ð¸Ð²ÐµÑ‚ cafÃƒÂ© ðŸ˜€'), '日本語 Привет café 😀');
  assert.equal(await text('mojibake-fixer', '“RÉSUMÉ” and rÃ©sumÃ©'), '“RÉSUMÉ” and résumé');
});

test('repeated words and phrases', async () => {
  const doubled = await call('duplicate-word-finder', { input: "This is is a test of the\nthe system. The the THE end. that that's" });
  assert.equal(doubled.text, 'line 1: "is" x2\nline 1: "the" x2\nline 2: "The" x3');
  assert.equal(await text('duplicate-word-finder', 'The the', { caseSensitive: true }), 'No repeated words found.');
  assert.equal(
    await text('repeated-phrase-finder', 'the quick brown fox. I saw the quick brown fox and the quick cat; the quick brown fox ran'),
    '4x the quick\n3x the quick brown fox',
  );
  assert.equal(await text('repeated-phrase-finder', 'a b a b c a', { minWords: 1, maxWords: 1 }), '3x a\n2x b');
  await assert.rejects(call('repeated-phrase-finder', { input: 'x', minWords: 3, maxWords: 2 }), ToolError);
});

test('text-redactor', async () => {
  const sample = 'Call 555-123-4567 or mail a@b.com from 192.168.1.10; card 4111 1111 1111 1111, not 4111 1111 1111 1112. Project Falcon by Jane Doe at https://x.io';
  const result = await call('text-redactor', { input: sample, terms: 'jane doe\nfalcon', urls: true });
  assert.equal(result.text, 'Call [PHONE] or mail [EMAIL] from [IP]; card [CARD], not 4111 1111 1111 1112. Project [REDACTED] by [REDACTED] at [URL]');
  assert.deepEqual(result.data, { redactions: 7, counts: { terms: 2, url: 1, email: 1, card: 1, ip: 1, phone: 1, number: 0 } });
  assert.equal(await text('text-redactor', 'a@b.com x', { style: 'block' }), '███████ x');
  assert.equal(await text('text-redactor', 'a@b.com 10.0.0.1', { emails: false, ips: false }), 'a@b.com 10.0.0.1');
  assert.equal(await text('text-redactor', 'ip 999.1.1.1 stays'), 'ip 999.1.1.1 stays');
  // An address at the end of a sentence is still an address, not a phone number.
  assert.equal(await text('text-redactor', 'Server: 192.168.0.1.'), 'Server: [IP].');
  assert.equal(await text('text-redactor', 'version 1.2.3.4.5'), 'version 1.2.3.4.5');
  assert.equal(await text('text-redactor', 'a (b) a', { terms: '(b)' }), 'a [REDACTED] a');
});

test('social tools', async () => {
  const counted = await data('social-character-counter', 'Hello 👨‍👩‍👧 https://example.com/very/long/path', { method: 'graphemes', urlLength: 23 });
  assert.equal(counted.count, 31);
  assert.equal(counted.remaining, 249);
  assert.equal(counted.codepoints, 46);
  assert.equal(counted.utf16, 49);
  // X's weighted count by default: the emoji family is 2 and the link 23.
  assert.equal((await data('social-character-counter', 'Hello 👨‍👩‍👧 https://example.com/very/long/path')).count, 32);
  assert.match(await text('social-character-counter', 'abc', { limit: 2 }), /^3 \/ 2 \(over by 1\)\nCounted as X's weighted count/);
  assert.match(await text('social-character-counter', 'é😀', { method: 'bytes', limit: 10 }), /^6 \/ 10 \(fits, 4 left\)\nCounted as UTF-8 bytes\./);
  await assert.rejects(call('social-character-counter', { input: 'x', limit: 0 }), ToolError);

  assert.equal(await text('caption-formatter', 'Line one  \n\n\nLine two\n\n'), 'Line one\n⠀\n⠀\nLine two');
  assert.equal(await text('caption-formatter', 'a\n\nb', { filler: 'dot' }), 'a\n.\nb');

  assert.equal(await text('hashtag-formatter', 'travel photography, #sunset, Sunset\n日本 旅行'), '#TravelPhotography #Sunset #日本旅行');
  assert.equal(await text('hashtag-formatter', 'Big Cat, small dog', { style: 'lower', separator: 'newline', max: 1 }), '#bigcat');
  // Digits alone make no hashtag on X or Instagram: skipped, and said in the note.
  const digits = await call('hashtag-formatter', { input: '2024, summer 2024' });
  assert.equal(digits.text, '#Summer2024');
  assert.match(digits.note!, /^1 hashtag, 11 characters in all\. Skipped #2024/);
});

test('thread-splitter keeps every post within the limit', async () => {
  const long = 'First sentence here. Second sentence is a bit longer than the first one. Third!\n\n'
    + 'New paragraph starts here and goes on. Supercalifragilisticexpialidociousandmuchmuchlongerthanthelimitallows end.';
  const result = (await call('thread-splitter', { input: long, limit: 50 })).data as { count: number; posts: { text: string; length: number }[] };
  assert.equal(result.count, 6);
  assert.equal(result.posts[0]!.text, 'First sentence here. 1/6');
  for (const post of result.posts) assert.ok(post.length <= 50, post.text);
  // Nothing is lost: the posts without their counters spell the input again.
  const rebuilt = result.posts.map((post) => post.text.replace(/ \d+\/6$/, '')).join(' ').replace(/\s+/g, '');
  assert.equal(rebuilt, long.replace(/\s+/g, ''));
  assert.equal(await text('thread-splitter', 'short'), 'short');
  assert.equal(await text('thread-splitter', 'One two. Three four.', { limit: 11, numbering: 'none' }), 'One two.\n\n---\n\nThree four.');
  assert.equal(await text('thread-splitter', 'One two. Three four.', { limit: 16, numbering: 'prefix' }), '1/2 One two.\n\n---\n\n2/2 Three four.');
  await assert.rejects(call('thread-splitter', { input: 'x', limit: 5 }), ToolError);
  await assert.rejects(call('thread-splitter', { input: '  ' }), ToolError);
});

test('Unicode-aware counting, comparing and splitting in the small text tools', async () => {
  const data = async (id: string, args: Record<string, unknown>) => (await call(id, args)).data as Record<string, any>;
  // Dutch ij is a letter pair, not every i and j.
  assert.equal((await data('language-detector', { input: 'I think it is just fine if Jim joins in with his skis and kit' })).language, 'en');
  // 830 words at 200 wpm is exactly 249 s, not 250.
  assert.match((await call('reading-time', { input: Array(830).fill('word').join(' ') })).text, /4 min 9 s/);
  const stats = await data('text-stats', { input: 'a\r\n\u{1F469}\u{1F3FD}\u200d\u{1F4BB}\u{1F1EB}\u{1F1F7}' });
  assert.deepEqual([stats.characters, stats.codePoints], [5, 9]);
  const freq = await data('character-frequency', { input: 'zｚ\u{10428}a e\u0301é', order: 'alphabet' });
  assert.deepEqual(freq.characters.map((c: { char: string }) => c.char), ['a', 'z', 'é', 'ｚ', '\u{10428}']);
  assert.equal((await data('palindrome-checker', { input: 'ΣΑΣ' })).palindrome, true);
  assert.equal((await data('palindrome-checker', { input: 'がか' })).palindrome, false);
  assert.match((await call('palindrome-checker', { input: '\u{1F44D}\u{1F3FD}ab', ignore: 'nothing' })).text, /backwards is "ba\u{1F44D}\u{1F3FD}"/u);
  assert.equal((await data('compare-lists', { a: 'Straße\ncafe\u0301', b: 'STRASSE\ncafé' })).counts.both, 2);
  assert.equal((await call('remove-duplicate-lines', { input: 'Straße\nSTRASSE', caseSensitive: false })).text, 'Straße');
  assert.equal((await call('comma-to-list', { input: ' a, b ', trim: false })).text, ' a\nb ');
  assert.match((await call('text-to-table', { input: '名前,x\n田中,30', format: 'ascii' })).text, /^\+------\+----\+$/m);
  assert.deepEqual(await data('folder-tree', { input: 'a/x.txt\rb/y.txt' }), { directories: 2, files: 2 });
  await assert.rejects(call('folder-tree', { input: 'a/'.repeat(2000) + 'f' }), /too deep/);
  assert.equal((await data('passive-voice-finder', { input: 'It cost 3.5 dollars and it was paid.' })).sentences, 1);
  assert.equal((await data('readability-score', { input: "Don't stop the well-known show." })).syllables, 6);
  assert.equal((await data('whitespace-visualizer', { input: 'a\u202f!' })).noBreakSpaces, 1);
});
