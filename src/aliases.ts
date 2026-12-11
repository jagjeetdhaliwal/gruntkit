// Other names people search for, each pointing at the Gruntkit tool (or browser
// app) that does the job. Every alias gets its own page on the website and works
// as a tool name in the CLI and MCP server, but agents are shown one canonical tool.
import type { Args } from './registry.ts';

export interface Alias {
  /** The alias id, used as the page URL and accepted wherever a tool id is. */
  id: string;
  /** Display name, written the way people search for it. */
  name: string;
  /** The tool (or, with `app`, the browser app) that does the job. */
  target: string;
  /** Set when the target is a browser-only app rather than a tool. */
  app?: boolean;
  /** Argument defaults this name implies; the caller can still override them. */
  preset?: Args;
  /** One sentence for the page, in the searcher's terms. */
  blurb: string;
  keywords?: string[];
}

export const aliases: Alias[] = [
  // Text
  { id: 'word-counter', name: 'Word Counter', target: 'text-stats', blurb: 'Count the words in any text, along with characters, lines and UTF-8 bytes.', keywords: ['word count', 'how many words'] },
  { id: 'character-counter', name: 'Character Counter', target: 'text-stats', blurb: 'Count characters with and without spaces, plus words, lines and bytes.', keywords: ['character count', 'letter count', 'char count'] },
  { id: 'line-counter', name: 'Line Counter', target: 'text-stats', blurb: 'Count the lines in a block of text, with word and character totals.', keywords: ['count lines', 'number of lines'] },
  { id: 'case-converter', name: 'Case Converter', target: 'case-convert', blurb: 'Change text to lower, UPPER, Title, camelCase, PascalCase, snake_case, kebab-case or CONSTANT_CASE.', keywords: ['change case', 'uppercase lowercase'] },
  { id: 'slug-generator', name: 'Slug Generator', target: 'slugify', blurb: 'Turn a title into a clean, lowercase URL slug with accents removed.', keywords: ['url slug', 'permalink'] },
  { id: 'kebab-case', name: 'kebab-case Converter', target: 'slugify', blurb: 'Convert text to kebab-case: lowercase words joined by hyphens.', keywords: ['kebab case', 'dash case', 'hyphen case'] },
  { id: 'diff-checker', name: 'Diff Checker', target: 'text-diff', blurb: 'Compare two texts line by line and see exactly what was added and removed.', keywords: ['compare text', 'text compare', 'find differences'] },
  { id: 'markdown-diff', name: 'Markdown Diff', target: 'text-diff', blurb: 'Compare two Markdown documents line by line and see what changed.', keywords: ['compare markdown'] },
  { id: 'markdown-editor', name: 'Markdown Editor', target: 'markdown-to-html', blurb: 'Write Markdown and get the HTML it renders to, following CommonMark and GitHub tables.', keywords: ['markdown writer', 'md editor'] },
  { id: 'markdown-preview', name: 'Markdown Preview', target: 'markdown-to-html', blurb: 'Preview Markdown as HTML: headings, lists, links, code and tables.', keywords: ['preview md', 'render markdown'] },
  { id: 'line-break-formatter', name: 'Line Break Formatter', target: 'caption-formatter', blurb: 'Keep the line breaks and spacing of a caption when you paste it into a social app.', keywords: ['instagram line breaks', 'caption spacing'] },

  // Data and developer
  { id: 'json-formatter', name: 'JSON Formatter', target: 'json-format', blurb: 'Pretty-print JSON with clean indentation so it is easy to read.', keywords: ['json beautifier', 'json pretty print'] },
  { id: 'json-validator', name: 'JSON Validator', target: 'json-validate', blurb: 'Check whether JSON is valid and see the line and column where it breaks.', keywords: ['json lint', 'json checker'] },
  { id: 'json-minifier', name: 'JSON Minifier', target: 'json-minify', blurb: 'Strip whitespace from JSON to make it as small as possible.', keywords: ['compress json', 'json compact'] },
  { id: 'json-sort-keys', name: 'JSON Sort Keys', target: 'json-format', preset: { sortKeys: true }, blurb: 'Sort the keys of every JSON object alphabetically and pretty-print the result.', keywords: ['sort json', 'alphabetize json'] },
  { id: 'yaml-json', name: 'YAML to JSON Converter', target: 'yaml-to-json', blurb: 'Convert YAML to JSON (for the other direction, see json-to-yaml).', keywords: ['yaml json', 'convert yaml'] },
  { id: 'sql-insert-generator', name: 'SQL INSERT Generator', target: 'csv-to-sql', blurb: 'Turn CSV rows into SQL INSERT statements, quoted correctly for your database.', keywords: ['csv to insert', 'generate insert statements'] },
  { id: 'mock-json', name: 'Mock JSON Generator', target: 'mock-data-generator', preset: { format: 'json' }, blurb: 'Generate realistic fake JSON records for tests and demos.', keywords: ['fake json', 'dummy json', 'test data'] },
  { id: 'mock-csv', name: 'Mock CSV Generator', target: 'mock-data-generator', preset: { format: 'csv' }, blurb: 'Generate realistic fake CSV rows for tests and demos.', keywords: ['fake csv', 'dummy csv', 'test data'] },
  { id: 'csv-missing', name: 'Missing Value Finder', target: 'csv-analyzer', blurb: 'Find empty and missing values in each column of a CSV file.', keywords: ['csv nulls', 'empty cells'] },
  { id: 'csv-formatter', name: 'CSV Formatter', target: 'csv-delimiter-converter', blurb: 'Re-write CSV with a different delimiter and consistent quoting.', keywords: ['csv delimiter', 'semicolon csv'] },
  { id: 'standard-deviation', name: 'Standard Deviation Calculator', target: 'statistics-calculator', blurb: 'Work out standard deviation and variance (sample and population) along with mean, median and quartiles.', keywords: ['std dev', 'variance calculator'] },
  { id: 'base64', name: 'Base64 Encoder', target: 'base64-encode', blurb: 'Encode text as Base64 (UTF-8 safe).', keywords: ['base64 encode', 'to base64'] },
  { id: 'url-encoder', name: 'URL Encoder', target: 'url-encode', blurb: 'Percent-encode text so it is safe to put in a URL.', keywords: ['urlencode', 'percent encoding'] },
  { id: 'url-decoder', name: 'URL Decoder', target: 'url-decode', blurb: 'Decode percent-encoded text from a URL back to readable text.', keywords: ['urldecode', 'decode url'] },
  { id: 'uuid-generator', name: 'UUID Generator', target: 'uuid-generate', blurb: 'Generate random version 4 UUIDs, one or many at a time.', keywords: ['guid generator', 'random uuid'] },
  { id: 'jwt-decoder', name: 'JWT Decoder', target: 'jwt-decode', blurb: 'Decode a JSON Web Token to read its header and payload (the signature is not verified).', keywords: ['decode jwt', 'jwt parser'] },
  { id: 'jwt-inspect', name: 'JWT Inspector', target: 'jwt-decode', blurb: 'Inspect a JWT: header, claims and readable issue and expiry dates.', keywords: ['token inspector', 'jwt claims'] },
  { id: 'timestamp-converter', name: 'Timestamp Converter', target: 'timestamp-convert', blurb: 'Convert between Unix timestamps and readable dates in either direction.', keywords: ['epoch converter', 'date to timestamp'] },
  { id: 'unix-timestamp', name: 'Unix Timestamp', target: 'timestamp-convert', blurb: 'Get the current Unix timestamp, or convert one to a date.', keywords: ['current timestamp', 'epoch time now'] },
  { id: 'hex-viewer', name: 'Hex Viewer', target: 'hex-dump', blurb: 'View any file as hex and ASCII, laid out like xxd.', keywords: ['hex editor', 'view file bytes'] },
  { id: 'zip-tool', name: 'ZIP Extractor', target: 'zip-extract', blurb: 'Extract the files from a ZIP archive, with size and checksum checks.', keywords: ['unzip online', 'open zip'] },
  { id: 'password-generator', name: 'Password Generator', target: 'password-generate', blurb: 'Generate strong random passwords from a secure random source.', keywords: ['random password', 'strong password'] },

  // Maths and everyday
  { id: 'scientific-calculator-pro', name: 'Scientific Calculator Pro', target: 'scientific-calculator', blurb: 'Evaluate expressions with powers, roots, trig, logs and constants, exactly where possible.', keywords: ['advanced calculator'] },
  { id: 'emi-calculator', name: 'EMI Calculator', target: 'loan-calculator', blurb: 'Work out the monthly instalment (EMI) on a loan, with total interest paid.', keywords: ['emi', 'monthly instalment', 'loan emi'] },
  { id: 'split-bill', name: 'Split Bill Calculator', target: 'tip-calculator', blurb: 'Split a bill and tip between people, with the cents shared out fairly.', keywords: ['split the bill', 'bill splitter'] },
  { id: 'countdown-timer', name: 'Countdown Calculator', target: 'duration-calculator', blurb: 'Find how long is left until a date and time, in days, hours and minutes.', keywords: ['time until', 'days until', 'countdown'] },

  // Design
  { id: 'color-tools', name: 'Color Converter', target: 'color-convert', blurb: 'Convert a colour between HEX, RGB, HSL and other formats.', keywords: ['color picker', 'hex to rgb', 'rgb to hex'] },
  { id: 'responsive-font-calculator', name: 'Responsive Font Size Calculator', target: 'clamp-generator', blurb: 'Make a CSS clamp() font size that scales smoothly between two screen widths.', keywords: ['fluid typography', 'css clamp font'] },
  { id: 'background-generator', name: 'Background Generator', target: 'mesh-gradient-generator', blurb: 'Generate a soft mesh-gradient background as CSS.', keywords: ['gradient background', 'css background'] },
  { id: 'css-pattern-generator', name: 'CSS Pattern Generator', target: 'pattern-generator', blurb: 'Generate repeating CSS background patterns: stripes, dots, grids and more.', keywords: ['css background pattern'] },

  // Images
  { id: 'jpg-to-png', name: 'JPG to PNG Converter', target: 'image-to-png', blurb: 'Convert JPG photos to PNG.', keywords: ['jpeg to png'] },
  { id: 'png-to-jpg', name: 'PNG to JPG Converter', target: 'image-to-jpg', blurb: 'Convert PNG images to JPG, filling transparent areas with a colour you choose.', keywords: ['png to jpeg'] },
  { id: 'jpg-to-webp', name: 'JPG to WebP Converter', target: 'image-to-webp', blurb: 'Convert JPG photos to smaller WebP files.', keywords: ['jpeg to webp'] },
  { id: 'png-to-webp', name: 'PNG to WebP Converter', target: 'image-to-webp', blurb: 'Convert PNG images to WebP, keeping transparency.', keywords: [] },
  { id: 'webp-to-jpg', name: 'WebP to JPG Converter', target: 'image-to-jpg', blurb: 'Convert WebP images to JPG so they open everywhere.', keywords: ['webp to jpeg'] },
  { id: 'webp-to-png', name: 'WebP to PNG Converter', target: 'image-to-png', blurb: 'Convert WebP images to PNG, keeping transparency.', keywords: [] },
  { id: 'avif-to-jpg', name: 'AVIF to JPG Converter', target: 'image-to-jpg', blurb: 'Convert AVIF images to JPG.', keywords: ['avif to jpeg'] },
  { id: 'avif-to-png', name: 'AVIF to PNG Converter', target: 'image-to-png', blurb: 'Convert AVIF images to PNG.', keywords: [] },
  { id: 'bmp-to-png', name: 'BMP to PNG Converter', target: 'image-to-png', blurb: 'Convert BMP bitmaps to PNG.', keywords: ['bitmap to png'] },
  { id: 'gif-to-png', name: 'GIF to PNG Converter', target: 'image-to-png', blurb: 'Convert a GIF (its first frame) to PNG.', keywords: [] },
  { id: 'batch-images', name: 'Batch Image Processor', target: 'batch-compress', blurb: 'Resize, convert and compress many images at once with the same settings.', keywords: ['bulk image resize', 'batch convert images'] },
  { id: 'image-transform', name: 'Batch Rotate and Flip', target: 'batch-rotate', blurb: 'Rotate or flip many images at once.', keywords: ['rotate images', 'flip images'] },
  { id: 'exif-remover', name: 'EXIF Remover', target: 'remove-metadata', blurb: 'Remove EXIF data such as GPS location and camera details from photos.', keywords: ['remove exif', 'strip metadata', 'remove gps from photo'] },
  { id: 'social-image-maker', name: 'Social Image Maker', target: 'social-image-resizer', blurb: 'Fit an image to the right size for Instagram, LinkedIn, X, YouTube and other platforms.', keywords: ['social media image size'] },

  // PDF
  { id: 'pdf-delete-blank', name: 'Remove PDF Pages', target: 'pdf-delete-pages', blurb: 'Remove pages from a PDF by page number or range.', keywords: ['delete pdf pages', 'remove pages from pdf'] },
  { id: 'pdf-screenshot', name: 'PDF Screenshot', target: 'pdf-viewer', app: true, blurb: 'Open a PDF and save any page as a PNG image at the resolution you choose.', keywords: ['pdf page to image', 'capture pdf page'] },

  // Audio and video
  { id: 'gif-maker-media', name: 'Images to GIF', target: 'gif-maker', blurb: 'Turn a set of still images into one animated GIF with a frame delay and looping.', keywords: ['images to gif', 'photos to gif', 'animated gif'] },
  { id: 'password-checker', name: 'Password Checker', target: 'password-strength-checker', blurb: 'Check how strong a password is, and what makes it easy to guess, without sending it anywhere.', keywords: ['check my password', 'password test', 'how secure is my password'] },
  { id: 'mp3-cutter', name: 'MP3 Cutter', target: 'audio-trimmer', preset: { format: 'mp3' }, blurb: 'Cut a section out of an MP3 (or any audio) by start and end time and save it as MP3.', keywords: ['cut mp3', 'trim mp3', 'ringtone maker'] },
  { id: 'video-to-mp3', name: 'Video to MP3', target: 'extract-audio', preset: { format: 'mp3' }, blurb: 'Save the soundtrack of a video as an MP3 file.', keywords: ['mp4 to mp3', 'mov to mp3', 'youtube video to mp3'] },
  { id: 'wav-to-mp3', name: 'WAV to MP3 Converter', target: 'audio-converter', preset: { format: 'mp3' }, blurb: 'Convert a WAV recording (or any audio) to MP3 at the bit rate you choose.', keywords: ['convert wav to mp3'] },
  { id: 'mp3-to-wav', name: 'MP3 to WAV Converter', target: 'audio-converter', preset: { format: 'wav' }, blurb: 'Convert an MP3 (or any audio) to an uncompressed WAV file, 16, 24 or 32-bit.', keywords: ['convert mp3 to wav'] },
  { id: 'mov-to-mp4', name: 'MOV to MP4 Converter', target: 'video-converter', preset: { format: 'mp4' }, blurb: 'Convert a MOV video (or MKV, AVI, WebM) to an MP4 that plays everywhere.', keywords: ['convert mov to mp4', 'iphone video to mp4'] },
  { id: 'mp4-to-webm', name: 'MP4 to WebM Converter', target: 'video-converter', preset: { format: 'webm' }, blurb: 'Convert an MP4 video to WebM (VP8 video, Opus audio) for the web.', keywords: ['convert mp4 to webm'] },
];

const byId = new Map(aliases.map((alias) => [alias.id, alias]));
export const getAlias = (id: string): Alias | undefined => byId.get(id);
