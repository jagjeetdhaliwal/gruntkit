import { defineTool, type Tool } from '../registry.ts';
import { textCase } from '../engines/text.ts';
import { textAnalyze } from '../engines/text/analyze.ts';
import { caseStyle } from '../engines/text/case.ts';
import { findReplace, lineNumbers, loremIpsum, whitespaceShow } from '../engines/text/edit.ts';
import { extract, extractNumbers } from '../engines/text/extract.ts';
import { phoneExtract } from '../engines/data/phone.ts';
import { fancyText } from '../engines/text/fancy.ts';
import { dedupeLines, lineOps, sortLines, stripHtml, textCleaner } from '../engines/text/lines.ts';
import { htmlToMarkdownEngine, markdownLinks, markdownToc, markdownToHtml } from '../engines/text/markdown.ts';
import { redact } from '../engines/text/redact.ts';
import { emailSignature } from '../engines/text/signature.ts';
import { doubledWords, repeatedPhrases } from '../engines/text/repeats.ts';
import { captionFormat, hashtagFormat, socialCount, threadSplit } from '../engines/text/social.ts';

const WORD_SPLIT = 'Words are split at spaces, punctuation and camelCase boundaries; punctuation and the accents of Latin, Greek and Cyrillic letters are dropped (é becomes e), while marks that are part of a letter (Japanese voicing, Indic vowel signs) stay.';

const fancy = (id: string, name: string, style: string, description: string, keywords: string[], input?: string): Tool =>
  defineTool(fancyText, { id, name, category: 'text', preset: { style, direction: 'fancy' }, description, keywords: ['unicode', 'font', ...keywords],
    ...(input ? { paramDescriptions: { input } } : {}) });

const ANALYZE_DEFAULTS = { wordsPerMinute: 200, speakingWordsPerMinute: 130 };

export const textTools: Tool[] = [
  // Case styles
  defineTool(textCase, { id: 'camel-case', name: 'camelCase Converter', category: 'text', preset: { to: 'camel' },
    description: `Convert text or an identifier to camelCase. ${WORD_SPLIT}`, keywords: ['identifier', 'rename', 'variable'] }),
  defineTool(textCase, { id: 'pascal-case', name: 'PascalCase Converter', category: 'text', preset: { to: 'pascal' },
    description: `Convert text or an identifier to PascalCase. ${WORD_SPLIT}`, keywords: ['identifier', 'class name', 'upper camel'] }),
  defineTool(textCase, { id: 'snake-case', name: 'snake_case Converter', category: 'text', preset: { to: 'snake' },
    description: `Convert text or an identifier to snake_case. ${WORD_SPLIT}`, keywords: ['identifier', 'underscore', 'python'] }),
  defineTool(textCase, { id: 'constant-case', name: 'CONSTANT_CASE Converter', category: 'text', preset: { to: 'constant' },
    description: `Convert text or an identifier to CONSTANT_CASE (upper snake case). ${WORD_SPLIT}`, keywords: ['screaming snake', 'env var', 'macro'] }),
  defineTool(textCase, { id: 'title-case', name: 'Title Case Converter', category: 'text', preset: { to: 'title' },
    description: 'Capitalise the first letter of every word, keeping punctuation, accents and line breaks as typed; text in all capitals is lowered first. A single identifier with no spaces (userAccountID) is split into words: User Account Id.', keywords: ['capitalize', 'heading', 'start case'] }),
  defineTool(textCase, { id: 'uppercase', name: 'Uppercase Converter', category: 'text', preset: { to: 'upper' },
    description: 'Convert every letter to upper case, leaving everything else as it is.', keywords: ['capitals', 'caps', 'upper'] }),
  defineTool(textCase, { id: 'lowercase', name: 'Lowercase Converter', category: 'text', preset: { to: 'lower' },
    description: 'Convert every letter to lower case, leaving everything else as it is.', keywords: ['small letters', 'lower'] }),
  defineTool(caseStyle, { id: 'dot-case', name: 'dot.case Converter', category: 'text', preset: { to: 'dot' },
    description: `Convert text or an identifier to dot.case: lower-case words joined by dots. ${WORD_SPLIT}`, keywords: ['identifier', 'property path', 'config key'] }),
  defineTool(caseStyle, { id: 'path-case', name: 'path/case Converter', category: 'text', preset: { to: 'path' },
    description: `Convert text or an identifier to path/case: lower-case words joined by slashes. ${WORD_SPLIT}`, keywords: ['identifier', 'slash', 'route'] }),
  defineTool(caseStyle, { id: 'sentence-case', name: 'Sentence Case Converter', category: 'text', preset: { to: 'sentence' },
    description: 'Lower-case text with a capital at the start of each sentence and line, and for the word I, keeping punctuation and line breaks; names lose their capitals, so check them. A single identifier with no spaces (userAccountID) becomes words: User account id.', keywords: ['identifier to label', 'humanize', 'capitalize first'] }),

  // Unicode text styles
  defineTool(fancyText, { id: 'fancy-text-generator', name: 'Fancy Text Generator', category: 'text', preset: { direction: 'fancy' },
    description: 'Restyle ASCII letters and digits with Unicode look-alike characters (bold, italic, script, fraktur, double-struck, monospace, circled, fullwidth, small caps and more); returns one style or all of them, one per line.',
    keywords: ['unicode', 'font', 'stylish', 'mathematical alphanumeric'] }),
  fancy('bold-text-generator', 'Bold Text Generator', 'bold', 'Rewrite ASCII letters and digits as Unicode mathematical bold characters, which stay bold where formatting is not available.', ['bold', 'strong']),
  fancy('italic-text-generator', 'Italic Text Generator', 'italic', 'Rewrite ASCII letters as Unicode mathematical italic characters; digits have no italic form and stay as they are.', ['italic', 'slanted']),
  fancy('cursive-text-generator', 'Cursive Text Generator', 'script', 'Rewrite ASCII letters as Unicode mathematical script (cursive) characters; digits stay as they are.', ['script', 'handwriting', 'calligraphy']),
  fancy('strikethrough-text', 'Strikethrough Text Generator', 'strikethrough', 'Cross out text with a line through every character, ready to paste where formatting is not available.', ['strike', 'crossed out'],
    'The text to strike through. Every character, including spaces, accents and punctuation, gets the combining long stroke (U+0336) after it.'),
  fancy('upside-down-text', 'Upside Down Text Generator', 'upside-down', 'Flip text upside down: the character order is reversed and each character is swapped for a rotated look-alike where one exists.', ['flip', 'rotate', 'reverse'],
    'The text to flip. Letters, digits and punctuation with a rotated look-alike are turned; accents are kept.'),
  fancy('small-caps-text', 'Small Caps Text Generator', 'small-caps', 'Rewrite lower-case ASCII letters as Unicode small capital letters; capitals, digits and x (which has no small capital) stay as they are.', ['small capitals']),
  fancy('bubble-text', 'Bubble Text Generator', 'circled', 'Rewrite ASCII letters and digits as Unicode circled characters.', ['circled', 'enclosed']),
  defineTool(fancyText, { id: 'fancy-to-plain-text', name: 'Fancy Text to Plain Text', category: 'text', preset: { direction: 'plain', style: 'all' },
    description: 'Turn Unicode styled letters and digits (bold, italic, script, fraktur, double-struck, sans, monospace, circled, fullwidth, small caps) back into plain ASCII and remove strikethrough and underline overlays; upside-down text is not reversed.',
    keywords: ['unicode', 'normalize', 'unstyle', 'remove font'],
    paramDescriptions: { input: 'Text written in fancy Unicode letters (𝐛𝐨𝐥𝐝, 𝓈𝒸𝓇𝒾𝓅𝓉, ⓑⓤⓑⓑⓛⓔ …) to turn back into plain letters.' } }),

  // Editing
  defineTool(findReplace, { id: 'find-replace', name: 'Find and Replace', category: 'text',
    description: 'Replace every occurrence (or the first) of a literal string or a JavaScript regular expression in text; returns the new text and the number of replacements.',
    keywords: ['search', 'substitute', 'regex', 'sed'] }),
  defineTool(lineNumbers, { id: 'line-numbers', name: 'Line Numbers', category: 'text',
    description: 'Add a number to the start of every line (choose start, step, separator and padding), or strip leading line numbers.',
    keywords: ['number lines', 'nl', 'prefix'] }),
  defineTool(whitespaceShow, { id: 'whitespace-visualizer', name: 'Whitespace Visualizer', category: 'text',
    description: 'Make whitespace visible: spaces become ·, tabs →, no-break spaces ⍽, line endings ␊ or ␍␊ (kept as line breaks), other invisible characters <U+XXXX>; also returns a count of each kind.',
    keywords: ['invisible characters', 'tabs', 'trailing spaces', 'crlf'],
    paramDescriptions: { input: 'The text to inspect. Text pasted into a web page loses Windows (CR LF) line endings: to check those, open the file instead.' } }),
  defineTool(loremIpsum, { id: 'lorem-ipsum', name: 'Lorem Ipsum Generator', category: 'text',
    description: 'Generate lorem ipsum placeholder text as a number of paragraphs, sentences or words; the same seed always returns the same text.',
    keywords: ['placeholder', 'dummy text', 'filler'] }),

  // Markdown
  defineTool(markdownToHtml, { id: 'markdown-to-html', name: 'Markdown to HTML', category: 'text',
    description: 'Render Markdown as HTML: CommonMark headings, paragraphs, emphasis, code, quotes, lists, links, images and reference links, plus GFM tables and strikethrough. Raw HTML in the source is escaped, not passed through, and link URLs with schemes other than http, https, mailto, tel and ftp are emptied.',
    keywords: ['render', 'commonmark', 'gfm', 'preview', 'convert'] }),
  defineTool(htmlToMarkdownEngine, { id: 'html-to-markdown', name: 'HTML to Markdown', category: 'text',
    description: 'Convert HTML to Markdown: headings, paragraphs, bold, italic, strikethrough, code, links, images, lists, quotes, rules and simple tables; other tags are dropped keeping their text, and script, style and head content is removed.',
    keywords: ['convert', 'turndown', 'commonmark'] }),
  defineTool(markdownToc, { id: 'markdown-toc', name: 'Markdown Table of Contents', category: 'text',
    description: 'Build a nested Markdown list of a document\'s headings, linked to GitHub-style anchors (lower case, punctuation removed, spaces to hyphens, repeats numbered -1, -2); headings inside code blocks are ignored.',
    keywords: ['toc', 'outline', 'headings', 'anchors'] }),
  defineTool(markdownLinks, { id: 'markdown-link-extractor', name: 'Markdown Link Extractor', category: 'text',
    description: 'List every link, autolink and image in a Markdown document, one per line as kind, URL and text separated by tabs; reference-style links are resolved and code is ignored.',
    keywords: ['urls', 'images', 'hrefs', 'references'] }),

  // Counting
  defineTool(textAnalyze, { id: 'text-analyzer', name: 'Text Analyzer', category: 'text', preset: { focus: 'all' },
    description: 'Measure a text: characters, graphemes, words, unique words, sentences, paragraphs, lines, average word and sentence length, longest word, and reading and speaking time at given words per minute.',
    keywords: ['statistics', 'word count', 'readability', 'metrics'] }),
  defineTool(textAnalyze, { id: 'reading-time', name: 'Reading Time Calculator', category: 'text', preset: { focus: 'time' },
    description: 'Estimate reading and speaking time as words divided by words per minute (defaults 200 and 130), rounded up to whole seconds.',
    keywords: ['estimate', 'minutes', 'wpm', 'speech length'] }),
  defineTool(textAnalyze, { id: 'sentence-counter', name: 'Sentence Counter', category: 'text', preset: { focus: 'sentences', ...ANALYZE_DEFAULTS },
    description: 'Count sentences: stretches of text ending in ., !, ? or … followed by whitespace or the end, plus a final unterminated one. Abbreviations such as "e.g. this" count as sentence ends; decimals such as 3.14 do not.',
    keywords: ['count', 'sentences'] }),
  defineTool(textAnalyze, { id: 'paragraph-counter', name: 'Paragraph Counter', category: 'text', preset: { focus: 'paragraphs', ...ANALYZE_DEFAULTS },
    description: 'Count paragraphs: blocks of text separated by one or more blank lines.',
    keywords: ['count', 'paragraphs', 'blocks'] }),

  // Cleaning and line operations
  defineTool(textCleaner, { id: 'text-cleaner', name: 'Text Cleaner', category: 'text',
    description: 'Clean up text in one pass with switchable steps: strip HTML, remove invisible characters, normalise spaces, straighten quotes, trim lines, collapse spaces and blank lines, remove empty or duplicate lines.',
    keywords: ['tidy', 'normalize', 'sanitize', 'whitespace'] }),
  defineTool(dedupeLines, { id: 'remove-duplicate-lines', name: 'Remove Duplicate Lines', category: 'text',
    description: 'Keep the first occurrence of every line and drop later repeats, preserving order; returns the text and how many lines were removed.',
    keywords: ['dedupe', 'unique', 'uniq', 'distinct'] }),
  defineTool(lineOps, { id: 'remove-empty-lines', name: 'Remove Empty Lines', category: 'text', preset: { op: 'remove-empty' },
    description: 'Delete every line that is empty or contains only whitespace.', keywords: ['blank lines', 'compact'] }),
  defineTool(lineOps, { id: 'remove-extra-spaces', name: 'Remove Extra Spaces', category: 'text', preset: { op: 'collapse-spaces' },
    description: 'Collapse every run of two or more spaces or tabs within a line into a single space; line breaks are kept.', keywords: ['collapse whitespace', 'double spaces'] }),
  defineTool(lineOps, { id: 'trim-whitespace', name: 'Trim Whitespace', category: 'text', preset: { op: 'trim' },
    description: 'Remove whitespace from the start and end of every line.', keywords: ['strip', 'trailing spaces', 'leading spaces'] }),
  defineTool(lineOps, { id: 'reverse-lines', name: 'Reverse Lines', category: 'text', preset: { op: 'reverse' },
    description: 'Reverse the order of the lines, so the last line comes first.', keywords: ['flip', 'tac', 'invert order'] }),
  defineTool(lineOps, { id: 'shuffle-lines', name: 'Shuffle Lines', category: 'text', preset: { op: 'shuffle' },
    description: 'Put the lines in a random order: every order is equally likely (a Fisher-Yates shuffle with a cryptographic random source), and the result differs each time.', keywords: ['randomize', 'random order', 'shuf'] }),
  defineTool(sortLines, { id: 'sort-lines', name: 'Sort Lines', category: 'text',
    description: 'Sort lines in dictionary order (accented letters beside their plain ones), by code point, in natural order (item2 before item10), by length or by numeric value, ascending or descending; equal lines keep their input order.',
    keywords: ['order', 'alphabetize', 'natural sort'] }),
  defineTool(lineOps, { id: 'smart-quotes', name: 'Smart Quotes to Straight', category: 'text', preset: { op: 'straight-quotes' },
    description: 'Replace curly single quotes and apostrophes (U+2018 to U+201B) with \' and curly double quotes (U+201C to U+201F) with ".', keywords: ['curly quotes', 'typographic', 'apostrophe', 'ascii'] }),
  defineTool(stripHtml, { id: 'strip-html-tags', name: 'Strip HTML Tags', category: 'text',
    description: 'Reduce HTML to its text: tags and comments are removed, script, style and head content is dropped, block elements become line breaks, whitespace is collapsed and character references are decoded.',
    keywords: ['plain text', 'remove tags', 'html to text'] }),

  // Extractors
  defineTool(extract, { id: 'extract-emails', name: 'Extract Emails', category: 'text', preset: { kind: 'emails' },
    description: 'List the email addresses found in text, one per line: addresses of the form name@domain.tld, internationalised ones included (RFC 6531, such as jörg@exämple.de). In Chinese, Japanese or Thai text, written without spaces, only the letters of other scripts are read as part of an address.', keywords: ['find', 'scrape', 'addresses'] }),
  defineTool(extract, { id: 'extract-urls', name: 'Extract URLs', category: 'text', preset: { kind: 'urls' },
    description: 'List the links found in text, one per line: anything starting with http://, https://, ftp:// or www., without trailing sentence punctuation.', keywords: ['find', 'links', 'scrape'] }),
  defineTool(extract, { id: 'extract-hashtags', name: 'Extract Hashtags', category: 'text', preset: { kind: 'hashtags' },
    description: 'List the #hashtags found in text, one per line: # followed by letters (with their combining marks), digits or underscores, with at least one letter. A # inside a link is the link\'s fragment, not a hashtag.', keywords: ['find', 'tags', 'social'] }),
  defineTool(extract, { id: 'extract-mentions', name: 'Extract Mentions', category: 'text', preset: { kind: 'mentions' },
    description: 'List the @mentions found in text, one per line: @ followed by letters, digits, underscores or inner dots, not part of an email address.', keywords: ['find', 'usernames', 'handles', 'social'] }),
  defineTool(phoneExtract, { id: 'extract-phone-numbers', name: 'Extract Phone Numbers', category: 'text',
    description: 'Find the phone numbers in text and list them normalised, one per line, as E.164 (+442079460958) or another format. Only numbers valid in their country\'s numbering plan count, so dates and order numbers are left out.',
    keywords: ['find', 'telephone', 'contacts', 'scrape phone numbers', 'normalise', 'e164'] }),
  defineTool(extractNumbers, { id: 'extract-numbers', name: 'Extract Numbers', category: 'text',
    description: 'List every number in text, one per line: digit runs with an optional decimal part (dot or comma) and an optional leading minus; the values are also returned as numbers. Exponents such as 1.5e3 are not read.', keywords: ['find', 'digits', 'figures', 'amounts'] }),

  // Repetition
  defineTool(doubledWords, { id: 'duplicate-word-finder', name: 'Duplicate Word Finder', category: 'text',
    description: 'Find words typed twice or more in a row, such as "the the", even across a line break; returns each with its line number.', keywords: ['doubled words', 'repeated', 'proofread', 'typo'] }),
  defineTool(repeatedPhrases, { id: 'repeated-phrase-finder', name: 'Repeated Phrase Finder', category: 'text',
    description: 'Find word sequences that occur more than once in a text, with their counts; phrases stay within a sentence, and a shorter phrase is left out when a longer one covers it equally often.', keywords: ['n-grams', 'repetition', 'frequency', 'overused'] }),

  // Redaction
  defineTool(redact, { id: 'text-redactor', name: 'Text Redactor', category: 'security',
    description: 'Mask email addresses, links, IPv4 addresses, card numbers that pass the Luhn check, phone-like numbers and any terms you list (whole words by default, ignoring case; é written as one character or as e plus an accent matches either way), replacing each with a label or with block characters; overlapping matches are masked as one. Matching is by pattern, so review the output before relying on it.', keywords: ['redact', 'mask', 'pii', 'anonymize', 'censor'] }),

  // Social
  defineTool(socialCount, { id: 'social-character-counter', name: 'Social Character Counter', category: 'social',
    description: 'Count the characters of a post against a limit you give (default 280) and report how many are left. By default it counts as X does (CJK characters and emoji 2 each, every link 23); it can also count graphemes, code points, UTF-16 units or bytes, and lists the count for Bluesky, Threads, Instagram and LinkedIn limits too.', keywords: ['post length', 'limit', 'tweet', 'caption'] }),
  defineTool(captionFormat, { id: 'caption-formatter', name: 'Caption Formatter', category: 'social',
    description: 'Make line breaks in a caption survive apps that drop empty lines: trailing spaces are removed and each blank line gets an invisible filler character.', keywords: ['line breaks', 'spacing', 'bio', 'paragraphs'] }),
  defineTool(hashtagFormat, { id: 'hashtag-formatter', name: 'Hashtag Formatter', category: 'social',
    description: 'Turn a list of words or phrases into hashtags: punctuation and spaces are removed, each phrase becomes one tag, duplicates are dropped; returns the tags with their count and total length. Tags of digits alone (#2024) are skipped, since X and Instagram do not link them.', keywords: ['tags', 'hashtags', 'camel case'] }),
  defineTool(threadSplit, { id: 'thread-splitter', name: 'Thread Splitter', category: 'social',
    description: 'Split a long text into numbered posts that each fit a character limit you give (default 280, counted as X counts: CJK characters and emoji 2 each, every link 23), breaking between paragraphs and sentences where possible and inside a word only when the word alone is too long. Links are never cut.', keywords: ['thread', 'split posts', 'chunks', 'tweetstorm'] }),

  // Email
  defineTool(emailSignature, { id: 'email-signature-generator', name: 'Email Signature Generator', category: 'business',
    description: 'Make an HTML email signature that looks the same in Gmail, Outlook and Apple Mail: a table layout with inline styles only, your name, role, phone, email, website, address, links and an optional photo, plus a plain-text version.',
    keywords: ['email signature', 'gmail signature', 'outlook signature', 'html signature', 'sign-off', 'footer'] }),
];
