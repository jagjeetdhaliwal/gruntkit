// How the website groups tools: first by what you have (a section, such as Images),
// then by the job you want done (a group, such as "Shrink & resize"). Every tool and
// every browser app sits in exactly one group; test/taxonomy.test.ts checks that.
// Each entry is "id" or "id=Short label"; without a label the site shows the name.
import type { Category } from './registry.ts';

export interface TaxonomyItem {
  id: string;
  /** Short display label for lists, such as "To PNG". Empty means "use the name". */
  label: string;
}

export interface JobGroup {
  /** Anchor on the section page. */
  id: string;
  title: string;
  items: TaxonomyItem[];
}

export interface Featured {
  id: string;
  /** Small line above the name, such as "Most used". */
  kicker: string;
  /** What the card says: one short sentence for a person (the tool's own description is written for agents). */
  blurb: string;
}

export interface Section {
  /** The page address: /images, /pdf, ... */
  slug: string;
  /** Short name for menus. */
  title: string;
  /** The page heading. */
  heading: string;
  /** A three-character mark shown beside the name in the sidebar. */
  glyph: string;
  /** The registry category whose tools this section holds. */
  category: Category;
  blurb: string;
  /** What you can do here, for the home page. */
  verbs: string;
  /** Kept out of the sidebar's main list and shown under "More". */
  minor?: boolean;
  featured: [Featured, Featured];
  groups: JobGroup[];
}

const group = (id: string, title: string, list: string): JobGroup => ({
  id,
  title,
  items: list.split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const at = part.indexOf('=');
    return at < 0 ? { id: part, label: '' } : { id: part.slice(0, at), label: part.slice(at + 1) };
  }),
});

export const SECTIONS: Section[] = [
  {
    slug: 'images', title: 'Images', heading: 'Image tools', glyph: 'IMG', category: 'images',
    blurb: 'Convert, shrink, crop and touch up pictures. Everything runs on your device.',
    verbs: 'Convert · compress · resize · crop · edit · strip metadata',
    featured: [{ id: 'photo-editor', kicker: 'Editor · in your browser', blurb: 'Crop, adjust, draw and add text to a photo, with layers and undo.' }, { id: 'image-compress', kicker: 'Most used', blurb: 'Make photos smaller for email and the web, with a size and quality you choose.' }],
    groups: [
      group('convert', 'Convert', 'image-convert=Any format, image-to-png=To PNG, image-to-jpg=To JPG, image-to-webp=To WebP, image-to-avif=To AVIF, image-to-ico=To ICO, image-to-base64=To Base64, image-to-ascii=To ASCII art, image-to-bmp=To BMP, batch-convert=Many at once'),
      group('formats', 'Other formats', 'raw-to-jpg=Camera RAW, heic-to-png=HEIC to PNG, heic-to-pdf=HEIC to PDF, jxl-to-jpg=JPEG XL to JPG, jpg-to-jxl=To JPEG XL, jp2-to-jpg=JPEG 2000, exr-to-png=OpenEXR, xcf-to-png=GIMP XCF, psd-to-png=Photoshop PSD, ai-to-png=Illustrator AI, tga-to-png=TGA, png-to-tga=To TGA, dds-to-png=DDS texture, ico-to-png=ICO to PNG, netpbm-to-png=PPM and PGM'),
      group('shrink', 'Shrink & resize', 'image-compress=Compress, image-compress-to-size=To a size in KB, image-optimizer=Optimise for web, image-resize=Resize, batch-resize=Resize many, batch-compress=Compress many, image-dimensions=Check size'),
      group('crop', 'Crop & rotate', 'image-crop=Crop, circle-crop=Circle crop, image-rotate=Rotate, image-flip=Flip, batch-rotate=Rotate many, batch-crop=Crop many, rounded-corners=Rounded corners, perspective-correct=Straighten a photographed page, image-deskew=Deskew a scan, image-border=Border, square-image-no-crop=Square without cropping, image-split=Split into tiles, image-canvas-size=Canvas size, trim-transparent=Trim empty edges'),
      group('effects', 'Effects', 'image-effects=All effects, image-filters=Filters, brightness-contrast=Brightness & contrast, hue-shift=Hue & saturation, gamma-correction=Gamma, blur-image=Blur, sharpen-image=Sharpen, grayscale-image=Grayscale, sepia-filter=Sepia, invert-image=Invert, duotone-generator=Duotone, colorize-image=Colorize, posterize-image=Posterize, threshold-image=Threshold, solarize-image=Solarize, emboss-image=Emboss, edge-detection=Edges, photo-to-sketch=Pencil sketch, halftone-generator=Halftone, pixel-art-maker=Pixel art, vignette-effect=Vignette, film-grain=Film grain, glitch-image=Glitch, oil-paint-effect=Oil paint, tilt-shift-effect=Tilt-shift, pixel-sort-effect=Pixel sort, chromatic-aberration=Chromatic aberration, image-dither=Dither, image-opacity=Opacity, red-eye-removal=Red eye'),
      group('backgrounds', 'Backgrounds', 'remove-background=Remove flat background, remove-white-background=Remove white background, green-screen-remover=Green screen, signature-extractor=Lift a signature'),
      group('ai', 'AI on your device', 'remove-object=Remove an object, inpaint-image=Fill marked areas, change-background=Change the background, blur-background=Blur the background, webcam-virtual-background=Webcam background, denoise-image=Remove noise, colorize-old-photo=Colourise an old photo, depth-map=Depth map, alt-text-generator=Alt text'),
      group('privacy', 'Privacy', 'remove-metadata=Remove EXIF and GPS, image-metadata=Read metadata, image-redact=Blur out parts, image-pixelate=Pixelate, image-metadata-editor=Edit EXIF dates and GPS'),
      group('look', 'Look & compare', 'image-viewer=Image viewer, image-compare=Compare two, image-color-picker=Colour picker, color-extractor=Extract colours, image-palette=Palette, image-color-blindness=Colour-blindness check, image-histogram=Histogram, jpeg-quality-estimator=JPEG quality, error-level-analysis=Error level analysis, perceptual-image-hash=Near-duplicates'),
      group('combine', 'Combine', 'panorama-stitch=Panorama, image-collage-maker=Collage, image-combine=Combine, screenshot-stitch-vertical=Stitch vertically, screenshot-stitch-horizontal=Stitch side by side, contact-sheet=Contact sheet, sprite-sheet-generator=Sprite sheet, gif-maker=GIF'),
      group('animation', 'Animations', 'apng-maker=APNG maker, gif-to-webp=GIF to WebP, webp-to-gif=WebP to GIF, apng-to-gif=APNG to GIF, gif-to-apng=GIF to APNG, gif-resize=Resize a GIF, gif-crop=Crop a GIF, gif-speed=GIF speed, gif-reverse=Reverse a GIF, gif-add-text=Text on a GIF, animated-webp-maker=Animated WebP maker'),
      group('print', 'Print', 'photo-print-layout=Photo print sheet, poster-tile-print=Poster on several pages, change-image-dpi=Change DPI'),
      group('diagrams', 'Diagrams & whiteboard', 'diagram-editor=Diagram editor, whiteboard=Whiteboard'),
      group('make', 'Make', 'photo-editor=Photo editor, favicon-generator=Favicon, text-favicon=Letter favicon, app-icon-generator=App icons, meme-generator=Meme, image-watermark=Watermark, add-caption=Caption, add-text-to-image=Add text, screenshot-studio=Screenshot backdrop, browser-mockup=Browser mockup, macos-window-frame=macOS frame, windows-window-frame=Windows frame, phone-mockup=Phone mockup, laptop-mockup=Laptop mockup, placeholder-image=Placeholder, sticker-maker=Sticker, image-drop-shadow=Drop shadow, polaroid-frame=Polaroid frame, photo-date-stamp=Date stamp, image-tile-pattern=Seamless tile, emoji-to-image=Emoji to image, letter-avatar=Initials avatar, identicon-generator=Identicon, image-to-stl-lithophane=Lithophane STL'),
    ],
  },
  {
    slug: 'pdf', title: 'PDFs', heading: 'PDF tools', glyph: 'PDF', category: 'pdf',
    blurb: 'Merge, split, reorder, sign and convert PDFs without uploading them.',
    verbs: 'Merge · split · reorder · sign · redact · to images',
    featured: [{ id: 'pdf-organizer', kicker: 'Editor · in your browser', blurb: 'Reorder, rotate, delete and combine pages by dragging thumbnails.' }, { id: 'pdf-merge', kicker: 'Most used', blurb: 'Join several PDFs into one file, in the order you choose.' }],
    groups: [
      group('pages', 'Organise pages', 'pdf-organizer=Page organiser, pdf-merge=Merge, pdf-split=Split, pdf-extract=Extract pages, pdf-delete-pages=Delete pages, pdf-extract-odd-even=Odd or even pages, pdf-reorder=Reorder, pdf-reverse=Reverse, pdf-duplicate=Duplicate pages, pdf-rotate=Rotate, pdf-interleave=Interleave two, pdf-split-by-size=Split by size, pdf-split-by-bookmarks=Split by bookmarks, pdf-split-in-half=Split pages in half, pdf-add-blank-pages=Add blank pages'),
      group('edit', 'Edit & stamp', 'pdf-editor=PDF editor, pdf-annotate=Annotate, pdf-studio=PDF studio, pdf-sign=Sign, pdf-page-numbers=Page numbers, pdf-header-footer=Header and footer, pdf-add-date=Add a date, pdf-bates=Bates numbers, pdf-watermark=Watermark, pdf-overlay=Letterhead or background, pdf-add-qr=QR code, pdf-bookmarks=Bookmarks, pdf-metadata-editor=Edit metadata, pdf-mail-merge=Mail merge'),
      group('convert', 'Convert', 'pdf-to-images=To images, pdf-to-png=To PNG, pdf-to-jpg=To JPG, pdf-to-webp=To WebP, pdf-to-text=To text, pdf-to-html=To HTML, images-to-pdf=Images to PDF, text-to-pdf=Text to PDF, markdown-to-pdf=Markdown to PDF, html-to-pdf=HTML to PDF, docx-to-pdf=Word to PDF, xlsx-to-pdf=Excel to PDF, pptx-to-pdf=PowerPoint to PDF, pdf-to-pptx=To PowerPoint, eml-to-pdf=Email to PDF, pdf-to-markdown=To Markdown, pdf-to-csv=Tables to CSV, pdf-to-tiff=To TIFF, pdf-to-long-image=To one long image, pdf-to-cbz=To CBZ, csv-to-pdf=CSV to PDF, rtf-to-pdf=RTF to PDF, odt-to-pdf=ODT to PDF, ods-to-pdf=ODS to PDF, xps-to-pdf=XPS to PDF, djvu-to-pdf=DjVu to PDF'),
      group('layout', 'Layout', 'pdf-n-up=N-up, pdf-booklet=Booklet, pdf-crop=Crop, pdf-margins=Margins, pdf-resize=Resize pages, pdf-poster-print=Poster print, pdf-invert-colors=Invert colours, pdf-deskew=Straighten scanned pages'),
      group('read', 'Read & inspect', 'pdf-viewer=Viewer, pdf-presentation=Present, pdf-read-aloud=Read aloud, pdf-word-counter=Word count, pdf-compare=Compare text, pdf-inspector=Metadata, pdf-structure=Structure, pdf-page-counter=Page count, pdf-page-dimensions=Page sizes, pdf-version=Version, pdf-fonts=Fonts, pdf-color-space=Colour spaces, pdf-size-analyzer=Size breakdown, pdf-reading-time=Reading time, pdf-visual-compare=Compare visually, pdf-extract-annotations=Export highlights, pdf-form-data-export=Export form data, pdf-accessibility-check=Accessibility check'),
      group('clean', 'Shrink & clean', 'pdf-compress=Compress, pdf-repack=Re-pack losslessly, pdf-remove-metadata=Remove metadata, pdf-flatten=Flatten form, pdf-attachments=Extract attachments, pdf-images=Extract images, pdf-remove-annotations=Remove comments, pdf-sanitize=Sanitise, pdf-linearize=Fast web view'),
      group('security', 'Passwords, signatures & redaction', 'pdf-redact=Redact, pdf-protect=Add a password, pdf-restrict=Restrict permissions, pdf-unlock=Remove password, pdf-change-password=Change password, pdf-digital-sign=Digitally sign, pdf-verify-signature=Verify signatures'),
    ],
  },
  {
    slug: 'text', title: 'Text', heading: 'Text tools', glyph: 'TXT', category: 'text',
    blurb: 'Count, change case, compare, clean up and pull things out of text.',
    verbs: 'Count · change case · diff · clean up · extract',
    featured: [{ id: 'text-stats', kicker: 'Most used', blurb: 'Count words, characters, sentences and lines as you type.' }, { id: 'text-diff', kicker: 'Compare two texts', blurb: 'See exactly what changed between two versions of a text.' }],
    groups: [
      group('count', 'Count', 'text-stats=Words & characters, text-analyzer=Analyse, reading-time=Reading time, sentence-counter=Sentences, paragraph-counter=Paragraphs, word-frequency=Word frequency, character-frequency=Letter frequency, keyword-density=Keyword density, duplicate-word-finder=Duplicate words, repeated-phrase-finder=Repeated phrases, language-detector=Detect language'),
      group('style', 'Check writing', 'readability-score=Readability, passive-voice-finder=Passive voice & long sentences, syllable-counter=Syllables, palindrome-checker=Palindromes'),
      group('case', 'Change case', 'case-convert=Any case, title-case=Title Case, sentence-case=Sentence case, uppercase=UPPERCASE, lowercase=lowercase, camel-case=camelCase, pascal-case=PascalCase, snake-case=snake_case, constant-case=CONSTANT_CASE, dot-case=dot.case, path-case=path/case, slugify=Slug'),
      group('clean', 'Clean up', 'text-cleaner=Clean text, remove-duplicate-lines=Remove duplicate lines, remove-empty-lines=Remove empty lines, remove-extra-spaces=Remove extra spaces, trim-whitespace=Trim, smart-quotes=Straighten quotes, strip-html-tags=Strip HTML, remove-punctuation=Remove punctuation, remove-accents=Remove accents, remove-emojis=Remove emojis, unicode-normalize=Unicode normalise, fancy-to-plain-text=Fancy to plain, whitespace-visualizer=Show whitespace'),
      group('lines', 'Lines & edits', 'text-diff=Compare two texts, find-replace=Find and replace, sort-lines=Sort lines, reverse-lines=Reverse lines, shuffle-lines=Shuffle lines, line-numbers=Number lines, line-filter=Filter lines, add-prefix-suffix=Add to each line, text-columns=Extract a column, wrap-text=Wrap text, split-text=Split into chunks, reverse-text=Reverse text, text-repeater=Repeat text'),
      group('extract', 'Extract', 'extract-emails=Emails, extract-urls=URLs, extract-phone-numbers=Phone numbers, extract-numbers=Numbers, extract-hashtags=Hashtags, extract-mentions=Mentions, markdown-link-extractor=Markdown links'),
      group('markdown', 'Markdown & documents', 'markdown-to-html=Markdown to HTML, html-to-markdown=HTML to Markdown, rtf-to-html=RTF to HTML, rtf-to-text=RTF to text, markdown-toc=Table of contents, markdown-formatter=Format Markdown, latex-editor=LaTeX editor, lorem-ipsum=Lorem ipsum, docx-to-text=Word to text, docx-to-html=Word to HTML, docx-to-markdown=Word to Markdown, odt-to-text=ODT to text, markdown-slides=Markdown slides, teleprompter=Teleprompter'),
      group('convert-documents', 'Convert documents', 'document-converter=Any format to any format, markdown-to-docx=Markdown to Word, html-to-docx=HTML to Word, latex-to-docx=LaTeX to Word, docx-to-latex=Word to LaTeX, markdown-to-latex=Markdown to LaTeX, odt-to-docx=ODT to Word, docx-to-odt=Word to ODT, rst-to-markdown=reStructuredText to Markdown, org-to-markdown=Org to Markdown, mediawiki-to-markdown=MediaWiki to Markdown'),
      group('fancy', 'Fancy text', 'fancy-text-generator=Fancy text, bold-text-generator=Bold, italic-text-generator=Italic, cursive-text-generator=Cursive, strikethrough-text=Strikethrough, upside-down-text=Upside down, small-caps-text=Small caps, bubble-text=Bubble, pig-latin=Pig Latin, leetspeak=Leetspeak'),
      group('symbols', 'Symbols, emoji & art', 'symbols-copy-paste=Symbols to copy, symbol-search=Find a symbol, emoji-search=Find an emoji, kaomoji=Kaomoji, invisible-text=Invisible character, ascii-art-text=ASCII art text, word-cloud=Word cloud, text-to-handwriting=Handwriting, glitch-text=Glitch text, glitch-text-remover=Remove glitch text'),
      group('lists', 'Lists & tables', 'compare-lists=Compare two lists, text-to-table=Text to table, remove-line-breaks=Remove line breaks, list-to-comma=List to commas, comma-to-list=Commas to list'),
      group('fix', 'Encodings & layout', 'encoding-converter=Encoding to UTF-8, mojibake-fixer=Fix garbled text, line-ending-converter=Line endings, tabs-to-spaces=Tabs and spaces, folder-tree=Folder tree'),
      group('proofread', 'Proofread & translate', 'grammar-checker=Grammar check, spell-checker=Spell check, thesaurus=Thesaurus, translator-offline=Translate offline'),
      group('spell', 'Spell it out', 'nato-alphabet=NATO alphabet, braille-translator=Braille'),
      group('study', 'Study & practice', 'citation-generator=Citation, flashcards=Flashcards, typing-test=Typing test, word-unscrambler=Unscramble words, wordle-helper=Wordle helper, reading-ruler=Reading ruler, bibtex-formatter=BibTeX, crossword-helper=Crossword helper, rhyme-finder=Rhymes'),
    ],
  },
  {
    slug: 'code', title: 'Code', heading: 'Code tools', glyph: '{ }', category: 'developer',
    blurb: 'Encode and decode, format, test regular expressions and build requests, exactly.',
    verbs: 'Format · minify · encode · decode · generate',
    featured: [{ id: 'html-playground', kicker: 'Playground · in your browser', blurb: 'Write HTML, CSS and JavaScript and see the page update as you type.' }, { id: 'base64-encode', kicker: 'Most used', blurb: 'Turn text or a file into Base64, and back again.' }],
    groups: [
      group('encode', 'Encode & decode', 'base64-encode=Base64 encode, base64-decode=Base64 decode, url-encode=URL encode, url-decode=URL decode, html-entities=HTML encode, html-decode=HTML decode, json-escape=JSON escape, json-unescape=JSON unescape, hex-encoder=Hex encode, hex-decoder=Hex decode, base32-encoder=Base32, binary-converter=To binary, ascii-converter=To ASCII codes, octal-converter=To octal, unicode-converter=Unicode escape, code-point-converter=Code points, unicode-inspector=Inspect Unicode, rot13=ROT13, morse-code=Morse code, base58-encoder=Base58, base85-encoder=Base85 / Ascii85, base45-encoder=Base45, quoted-printable=Quoted-printable, punycode-converter=Punycode, string-escape=Escape for code'),
      group('hashes', 'Hashes & checksums', 'hash-blake3=BLAKE3 / BLAKE2, crc32-checksum=CRC and Adler-32, sri-hash=SRI hash, argon2-hash=Argon2, scrypt-hash=scrypt, pbkdf2-hash=PBKDF2, htpasswd-generator=.htpasswd'),
      group('certs', 'Certificates & keys', 'x509-decoder=Decode a certificate, csr-generator=Make a CSR, self-signed-cert=Self-signed certificate, pem-jwk-converter=PEM and JWK, ssh-key-fingerprint=SSH fingerprint, jwt-verify=Verify a JWT'),
      group('auth', 'Auth & security headers', 'pkce-generator=PKCE, oauth-url-builder=OAuth URL, saml-decoder=Decode SAML, basic-auth-header=Basic auth header, cookie-parser=Parse cookies, csp-builder=CSP'),
      group('format', 'Format & minify', 'css-formatter=Format CSS, css-minifier=Minify CSS, html-formatter=Format HTML, html-minifier=Minify HTML, sql-formatter=Format SQL, sql-minifier=Minify SQL, xml-formatter=Format XML, xml-validator=Validate XML, yaml-formatter=Format YAML, code-to-image=Code to image'),
      group('json', 'JSON & YAML', 'jq-playground=jq playground, jq-filter=jq filter, json-path=JSONPath, json-flatten=Flatten JSON, json-unflatten=Unflatten JSON, json-to-typescript=To TypeScript, json-to-go=To Go, json-to-rust=To Rust, json-to-python=To Python, json-to-pydantic=To Pydantic, json-to-java=To Java, json-to-kotlin=To Kotlin, json-to-csharp=To C#, json-to-swift=To Swift, json-to-dart=To Dart, json-to-zod=To Zod, json-to-php=To PHP, yaml-to-json=YAML to JSON, json-to-yaml=JSON to YAML'),
      group('generate', 'Generate', 'mock-data-generator=Mock data, csv-to-sql=CSV to SQL, json-to-sql=JSON to SQL, sql-in-clause=SQL IN list, hash-generator=Hashes, nanoid-generator=Nano ID, jwt-generator=Sign a JWT, docker-run-to-compose=docker run to Compose'),
      group('web', 'Web & HTTP', 'http-client=HTTP client, curl-converter=Convert cURL, curl-generator=cURL, fetch-generator=fetch(), axios-generator=Axios, httpie-generator=HTTPie, http-status=Status codes, http-headers-reference=Headers, mime-lookup=MIME types, user-agent=User agent, url-parser=Parse a URL, query-string-parser=Parse a query, query-string-builder=Build a query, url-cleaner=Clean a URL, utm-cleaner=Strip UTM, utm-builder=UTM link'),
      group('regex', 'Regular expressions', 'regex-tester=Test, regex-match-extractor=Extract matches, regex-splitter=Split, regex-escape=Escape, regex-library=Pattern library'),
      group('git', 'Git & versions', 'git-commands=Git commands, conventional-commit=Commit message, git-branch-name=Branch name, gitignore-generator=.gitignore, github-url-parser=GitHub URL, semver-parser=Parse a version, semver-calculator=Bump a version, semver-compare=Compare versions, semver-sort=Sort versions'),
      group('network', 'Network & system', 'cron-helper=Explain cron, subnet-calculator=Subnet, cidr-splitter=Split CIDR, ip-range-to-cidr=Range to CIDR, ipv6-calculator=IPv6, ip-converter=IP formats, ip-geolocation-offline=IP location, chmod-calculator=chmod, ascii-table=ASCII table'),
      group('site-files', 'Site files & SEO', 'robots-txt-generator=robots.txt, robots-txt-tester=Test robots.txt, sitemap-generator=Sitemap, meta-tag-generator=Meta tags, og-preview=Share preview, schema-markup-generator=JSON-LD schema, web-manifest-generator=Web app manifest, security-txt-generator=security.txt, htaccess-redirects=Redirect rules'),
      group('config-files', 'Config files', 'toml-to-json=TOML to JSON, json-to-toml=JSON to TOML, yaml-to-toml=YAML to TOML, toml-to-yaml=TOML to YAML, ini-to-json=INI to JSON, json-to-ini=JSON to INI, properties-to-yaml=.properties to YAML, yaml-to-properties=YAML to .properties, plist-to-json=Plist to JSON, json-to-plist=JSON to plist, json5-to-json=JSON5 / JSONC to JSON, env-to-json=.env to JSON or YAML, json-to-env=JSON to .env, hcl-to-json=HCL / Terraform to JSON'),
      group('devops', 'DevOps & APIs', 'compose-validator=Check a Compose file, k8s-yaml-validator=Check Kubernetes YAML, k8s-manifest-generator=Kubernetes manifest, github-actions-validator=Check a workflow, openapi-viewer=OpenAPI viewer'),
      group('source', 'Source code', 'js-beautifier=Format JavaScript, typescript-formatter=Format TypeScript, js-minifier=Minify JavaScript, ts-to-js=TypeScript to JavaScript, typescript-check=Type-check TypeScript, html-to-jsx=HTML to JSX, svg-to-jsx=SVG to React, css-to-js-object=CSS to JS object, json-schema-to-typescript=JSON Schema to TypeScript, graphql-to-typescript=GraphQL to TypeScript, graphql-formatter=Format GraphQL, syntax-highlighter=Highlight code, regex-visualizer=Regex diagram'),
      group('playgrounds', 'Playgrounds', 'html-playground=HTML + CSS + JS, css-playground=CSS, javascript-playground=JavaScript, python-playground=Python, browser-info=Browser info, keyboard-tester=Keyboard tester'),
      group('ids', 'IDs & test data', 'uuid-decoder=Decode a UUID, ulid-generator=ULID / KSUID / UUIDv7, snowflake-decoder=Snowflake ID, objectid-to-date=ObjectId date, random-mac-address=MAC address, random-ip-address=Random IP'),
      group('payloads', 'Payloads & logs', 'protobuf-decoder=Protobuf, msgpack-decoder=MessagePack / CBOR / BSON, base64-to-image=Base64 to image, base64-to-file=Base64 to file, har-viewer=HAR file, log-parser=Access logs'),
      group('sockets', 'Sockets, ports & permissions', 'websocket-tester=WebSocket tester, port-reference=Port numbers, umask-calculator=umask'),
      group('markup', 'XML & HTML snippets', 'xpath-tester=XPath, xslt-transformer=XSLT, html-table-generator=HTML table, markdown-table-generator=Markdown table, html-accessibility-check=Accessibility check, mailto-generator=mailto: link, youtube-embed-generator=YouTube embed, aria-reference=ARIA roles'),
      group('css-gen', 'CSS generators', 'css-grid-generator=Grid, flexbox-generator=Flexbox, clip-path-generator=clip-path, css-animation-generator=Keyframes, cubic-bezier-editor=Easing curve, css-loader-generator=Spinner, css-gradient-text=Gradient text, css-filter-generator=Filters, css-scrollbar-generator=Scrollbars, css-toggle-generator=Toggle switch, css-triangle=Triangle, css-specificity=Specificity, scss-to-css=SCSS / Sass to CSS, less-to-css=Less to CSS, font-face-generator=@font-face, design-tokens-converter=Design tokens'),
      group('svg-code', 'SVG for the web', 'svg-to-data-uri=SVG data URI, svg-sprite-generator=SVG sprite, svg-path-editor=Path editor'),
      group('project', 'Project files', 'git-diff-viewer=Patch viewer, license-generator=Licence, badge-generator=README badge, semver-range-checker=npm version range'),
    ],
  },
  {
    slug: 'data', title: 'Data', heading: 'Data tools', glyph: 'DAT', category: 'data',
    blurb: 'Format and check JSON, clean and convert CSV, and work out statistics.',
    verbs: 'CSV ⇄ JSON · validate · query · chart',
    featured: [{ id: 'csv-studio', kicker: 'Workbench · in your browser', blurb: 'Open a spreadsheet file to sort, filter, edit and chart it.' }, { id: 'json-format', kicker: 'Most used', blurb: 'Tidy messy JSON into readable, indented text and spot errors.' }],
    groups: [
      group('json', 'JSON', 'json-format=Format, json-validate=Validate, json-minify=Minify, json-diff=Compare, json-schema=Schema, json-studio=JSON workbench, json-viewer=Tree viewer'),
      group('csv', 'CSV', 'csv-studio=CSV workbench, csv-validator=Validate, csv-analyzer=Analyse columns, csv-cleaner=Clean, csv-duplicates=Duplicate rows, csv-split-column=Split a column, csv-merge-columns=Merge columns, csv-sort-filter=Sort and filter, csv-transpose=Transpose, csv-sample=Random sample, csv-split=Split into files, csv-combine=Combine files, csv-join=Join two (VLOOKUP), data-anonymizer=Anonymise columns, email-list-cleaner=Clean an email list, csv-sql-query=Query with SQL'),
      group('query', 'Query with SQL', 'sql-playground=SQL playground, sql-query=Run SQL on CSV'),
      group('summarise', 'Pivot & charts', 'pivot-table=Pivot table, csv-pivot=Pivot to CSV, chart-maker=Chart maker, csv-chart=Chart a CSV'),
      group('spreadsheets', 'Excel & spreadsheets', 'excel-viewer=View a workbook, spreadsheet-converter=Convert xlsx / xls / ods, excel-to-csv=Excel to CSV, excel-to-json=Excel to JSON, json-to-excel=JSON to Excel, xml-to-excel=XML to Excel, excel-merge=Merge Excel files, excel-split=Split a workbook, excel-compare=Compare two'),
      group('convert', 'Convert', 'csv-to-json=CSV to JSON, json-to-csv=JSON to CSV, csv-delimiter-converter=Change delimiter, tsv-to-csv=TSV to CSV, csv-to-tsv=CSV to TSV, json-to-markdown-table=To a Markdown table, json-to-html-table=To an HTML table, html-table-to-csv=HTML table to CSV, sql-insert-to-csv=SQL INSERTs to CSV, sqlite-to-csv=SQLite to CSV, csv-to-parquet=CSV to Parquet, parquet-viewer=View a Parquet file'),
      group('contacts', 'Contacts & calendars', 'vcf-to-csv=VCF to CSV, csv-to-vcf=CSV to VCF, vcf-merge-split=Merge or split VCF files, phone-number-formatter=Format phone numbers, name-splitter=Split full names, ics-viewer=Read an .ics file, ics-to-csv=ICS to CSV, csv-to-ics=CSV to ICS, ics-event-generator=Add-to-calendar file'),
      group('statistics', 'Statistics', 'statistics-calculator=Statistics, percentile-calculator=Percentiles, sample-size-calculator=Sample size, margin-of-error=Margin of error, confidence-interval=Confidence interval, t-test-calculator=t-test, chi-square-calculator=Chi-square, anova-calculator=One-way ANOVA, correlation-calculator=Correlation, linear-regression=Linear regression, p-value-calculator=p-value, ab-test-significance=A/B test significance'),
      group('maps', 'Maps & GPS', 'coordinate-converter=Convert coordinates, distance-between-coordinates=Distance between points, gpx-to-kml=GPX and KML, kml-to-geojson=KML and GeoJSON, csv-to-geojson=CSV and GeoJSON, shapefile-to-geojson=Shapefile and GeoJSON, wkt-to-geojson=WKT and GeoJSON, gpx-viewer=View a GPX track, gpx-track-stats=Track distance and climb, fit-to-gpx=FIT or TCX to GPX, gpx-merge-split=Merge or split GPX, geojson-validator=Check GeoJSON, polyline-codec=Encoded polylines, geohash-converter=Geohash'),
      group('xml-lines', 'XML, JSON Lines & schemas', 'xml-to-json=XML to JSON, json-to-xml=JSON to XML, xml-to-csv=XML to CSV, csv-to-xml=CSV to XML, jsonl-to-json=JSON Lines to JSON, json-to-jsonl=JSON to JSON Lines, json-schema-validator=Validate against a schema'),
    ],
  },
  {
    slug: 'numbers', title: 'Numbers & everyday', heading: 'Numbers and everyday tools', glyph: '123', category: 'utilities',
    blurb: 'Calculators, unit converters, dates and time zones, planners, timers, games and QR codes.',
    verbs: 'Calculators · units · time zones · durations',
    featured: [{ id: 'scientific-calculator', kicker: 'Most used', blurb: 'Trigonometry, logarithms, powers and roots, typed as a formula.' }, { id: 'unit-converter', kicker: 'Every unit', blurb: 'Length, weight, temperature, volume, speed and hundreds more.' }],
    groups: [
      group('maths', 'Maths', 'scientific-calculator=Calculator, percentage-calculator=Percentage, percentage-change=Percent change, ratio-calculator=Ratio, proportion-calculator=Proportion, average-calculator=Average, weighted-average=Weighted average, exponent-calculator=Powers and roots, factorial-calculator=Factorial, fraction-calculator=Fractions, gcd-lcm=GCD and LCM, prime-checker=Prime check, modulo-calculator=Modulo, logarithm-calculator=Logarithm, quadratic-solver=Quadratic, equation-solver=Equations, long-division=Long division, graphing-calculator=Graphing calculator, function-table=Table of values, unit-circle=Unit circle, square-root-calculator=Square roots, prime-factorization=Prime factors, summation-calculator=Sigma sums, rounding-calculator=Rounding, significant-figures=Significant figures, scientific-notation=Scientific notation, percent-error=Percent error, big-number-calculator=Big numbers, binary-calculator=Binary and hex'),
      group('money', 'Money', 'loan-calculator=Loan, mortgage-calculator=Mortgage, compound-interest=Compound interest, simple-interest=Simple interest, cagr-calculator=CAGR, rule-of-72=Rule of 72, sip-calculator=SIP, savings-goal=Savings goal, inflation-calculator=Inflation, inflation-by-country=Inflation by country, currency-converter=Currency converter, historical-exchange-rates=Past exchange rates, currency-chart=Currency chart, discount-calculator=Discount, vat-calculator=VAT and sales tax, tip-calculator=Tip and split, unit-price=Unit price, apy-calculator=APY, cd-calculator=CD and term deposit, present-value=Present and future value, npv-irr-calculator=NPV and IRR, annuity-calculator=Annuity payout, rd-calculator=Recurring deposit, ppf-calculator=PPF'),
      group('loans', 'Loans, debt & homes', 'apr-calculator=APR with fees, credit-card-payoff=Credit card payoff, debt-payoff=Snowball or avalanche, debt-to-income=Debt-to-income, student-loan-calculator=Student loan, car-lease-calculator=Car lease, refinance-calculator=Refinance, extra-mortgage-payment=Mortgage overpayment, house-affordability=House affordability, down-payment-calculator=Down payment, rent-vs-buy=Rent vs buy, loan-comparison=Compare two loans, stamp-duty-calculator=UK stamp duty, amortization-schedule=Amortisation schedule'),
      group('investing', 'Investing & retirement', 'investment-calculator=Investment growth, retirement-calculator=Retirement, 401k-calculator=401(k), stock-return=Stock return, stock-average-cost=Average cost, dividend-yield=Dividend yield, bond-yield=Bond yield, position-size=Position size, options-profit=Options profit, crypto-profit=Crypto profit'),
      group('budget', 'Budget & pay', 'budget-calculator=50/30/20 budget, net-worth-calculator=Net worth, emergency-fund=Emergency fund, pay-raise-calculator=Pay raise, overtime-calculator=Overtime, take-home-pay=Take-home pay, epf-calculator=EPF, gratuity-calculator=Gratuity, hra-calculator=HRA exemption'),
      group('units', 'Units', 'unit-converter=Any unit, length-converter=Length, feet-inches-to-cm=Feet and inches to cm, weight-converter=Weight, area-converter=Area, volume-converter=Volume, speed-converter=Speed, temperature-converter=Temperature, fuel-economy-converter=Fuel economy, bytes-converter=Bytes, angle-converter=Angle, aspect-ratio=Aspect ratio, dpi-calculator=DPI and print size, resolution-calculator=Resolution, grams-to-cups=Grams to cups, shoe-size=Shoe sizes, ring-size=Ring sizes'),
      group('geometry', 'Geometry', 'area-calculator=Area, volume-calculator=Volume, surface-area-calculator=Surface area, pythagorean-calculator=Pythagoras, triangle-calculator=Triangles, slope-calculator=Slope and lines, distance-midpoint=Distance and midpoint'),
      group('algebra', 'Algebra', 'cubic-solver=Polynomial roots, matrix-calculator=Matrices, complex-number-calculator=Complex numbers, vector-calculator=Vectors, sequence-calculator=Sequences'),
      group('calculus', 'Calculus & symbolic algebra', 'derivative-calculator=Derivatives, integral-calculator=Integrals, limit-calculator=Limits, simplify-expression=Simplify and factor'),
      group('probability', 'Probability', 'probability-calculator=Two events, normal-distribution=Normal distribution, z-score-calculator=Z-score, permutation-combination=nPr and nCr, binomial-probability=Binomial, expected-value=Expected value'),
      group('time', 'Dates & time', 'todays-date=Today\'s date, timestamp-convert=Timestamps, date-difference=Days between, add-days=Add days, duration-calculator=Duration, time-calculator=Add up times, relative-time=Relative time, week-number=Week number, iso-8601-formatter=ISO 8601, working-days=Working days, timezone-converter=Time zones, world-clock=World clock'),
      group('timers', 'Timers', 'stopwatch=Stopwatch, timer=Countdown timer, pomodoro-timer=Pomodoro, interval-timer=Interval timer'),
      group('days', 'Days & years', 'days-until=Days until, day-of-week=Day of the week, day-of-year=Day of the year, leap-year-checker=Leap year, fiscal-quarter=Fiscal quarter, event-countdown=Countdown page'),
      group('clocks', 'Clocks & hours', 'military-time=24-hour time, hours-to-decimal=Hours to decimal, meeting-planner=Meeting planner, alarm-clock=Alarm clock, fullscreen-clock=Fullscreen clock'),
      group('calendars', 'Calendars & signs', 'hijri-converter=Hijri, hebrew-date-converter=Hebrew, persian-date-converter=Persian (Jalali), nepali-date-converter=Nepali (BS), chinese-zodiac=Chinese zodiac, zodiac-sign=Star sign'),
      group('sky', 'Sun & moon', 'sunrise-sunset=Sunrise and sunset, moon-phase=Moon phase'),
      group('everyday', 'Everyday', 'age-calculator=Age, bmi-calculator=BMI, calorie-calculator=Calories, pace-calculator=Running pace, fuel-cost-calculator=Fuel cost, electricity-cost-calculator=Electricity cost, sleep-calculator=Sleep cycles'),
      group('school', 'School & grades', 'cgpa-to-percentage=CGPA to percentage, attendance-calculator=Attendance, final-grade-calculator=Final grade, test-grade-calculator=Test score to grade, multiplication-table=Times tables, times-table-practice=Times-table practice, math-worksheet=Maths worksheets'),
      group('home', 'Home & shipping', 'concrete-calculator=Concrete, paint-calculator=Paint, tile-calculator=Tiles, btu-calculator=Air conditioner size, pool-volume=Pool and aquarium volume, solar-panel-calculator=Solar panels, tv-size-distance=TV size and distance, rent-split-by-room=Fair rent split, power-converter=Watts to amps, dimensional-weight=Volumetric weight, cbm-calculator=CBM, plant-spacing=Plant spacing'),
      group('diy', 'Building & DIY', 'flooring-calculator=Flooring, mulch-calculator=Mulch and gravel, roofing-calculator=Roofing, roof-pitch=Roof pitch, drywall-calculator=Drywall, wallpaper-calculator=Wallpaper, brick-calculator=Bricks and blocks, fence-calculator=Fence, deck-calculator=Deck, stair-calculator=Stairs, board-foot=Board feet'),
      group('kitchen', 'Kitchen', 'oven-temperature=Oven temperature and gas marks, baking-pan-converter=Baking tin sizes, roast-time=Roast and turkey times, bakers-percentage=Baker\'s percentage, pizza-dough=Pizza dough, coffee-ratio=Coffee ratio'),
      group('health', 'Health & nutrition', 'macro-calculator=Macros, protein-calculator=Protein, ideal-weight=Ideal weight, lean-body-mass=Lean body mass, waist-hip-ratio=Waist-to-hip and height, water-intake=Water intake, blood-sugar-converter=Blood sugar units, a1c-converter=A1C and average glucose, quit-smoking-savings=Quit smoking savings'),
      group('fitness', 'Fitness & training', 'heart-rate-zones=Heart-rate zones, vo2-max=VO2 max, one-rep-max=One-rep max, powerlifting-score=Wilks and DOTS, calories-burned=Calories burned, steps-to-distance=Steps to distance, race-time-predictor=Race time predictor, cycling-power=Cycling power'),
      group('family', 'Pregnancy & children', 'ovulation-calculator=Ovulation, due-date-calculator=Due date, baby-growth-percentile=Growth percentiles, child-height-predictor=Child height, baby-name-explorer=Baby name popularity'),
      group('pets', 'Pets', 'dog-age=Dog age, cat-age=Cat age, dog-food-calculator=Dog food, pet-due-date=Pet due date, chocolate-toxicity-dog=Dog ate chocolate'),
      group('sizes', 'Sizes & paper', 'clothing-size-converter=Clothing sizes, bra-size-calculator=Bra sizes, paper-sizes=Paper sizes'),
      group('cars', 'Cars & EVs', 'tire-size-calculator=Tyre sizes, gear-ratio=Gear ratios, horsepower-torque=Horsepower and torque, engine-displacement=Engine size (cc), two-stroke-mix=Two-stroke mix, car-depreciation=Depreciation, ev-charging-cost=EV charging cost, ev-range=EV range, vin-check-digit=VIN check'),
      group('travel', 'Travel', 'speed-eta=Arrival time, distance-between-cities=Distance between cities, plug-voltage-by-country=Plugs and voltage, tipping-by-country=Tipping customs'),
      group('formats', 'Number formats', 'number-base-converter=Number bases, roman-numerals=Roman numerals, number-to-words=Number to words, amount-in-words=Amount in words'),
      group('random', 'Random', 'random-number=Number, random-picker=Pick from a list, dice-roller=Dice, coin-flip=Coin flip, random-name=Name, random-color=Colour, random-date=Date, random-country=Country, random-animal=Animal, answer-ball=Yes or no, random-word=Word, random-sentence=Sentence, random-letter=Letter, username-generator=Username, fantasy-name-generator=Fantasy name'),
      group('codes', 'QR & barcodes', 'qr-generator=QR code, wifi-qr=Wi-Fi QR, vcard-qr=Contact QR, upi-qr=UPI payment QR, qr-scanner=Read a QR code, barcode-generator=Barcode, ean-barcode=EAN-13, upc-barcode=UPC-A'),
      group('plan', 'Plan & focus', 'todo-list=To-do list, kanban-board=Kanban board, habit-tracker=Habit tracker, mind-map=Mind map, breathing-exercise=Breathing'),
      group('games', 'Games & draws', 'secret-santa=Secret Santa, team-generator=Teams, tournament-bracket=Tournament bracket, click-speed-test=Click speed, scoreboard=Scoreboard, tally-counter=Tally counter, chess-clock=Chess clock, bingo-caller=Bingo caller, love-calculator=Love calculator'),
      group('sports', 'Sports & ratings', 'golf-handicap=Golf handicap, bowling-score=Bowling score, batting-average=Batting average and ERA, cricket-run-rate=Cricket run rate, climbing-grade-converter=Climbing grades, elo-calculator=Elo rating'),
      group('gaming', 'Video games', 'block-circle-generator=Block circles and spheres, nether-calculator=Nether portals, sensitivity-converter=Mouse sensitivity, fps-frame-time=FPS and frame time, drop-chance=Drop chance, poker-odds=Poker odds, reaction-time-test=Reaction time'),
      group('puzzles', 'Puzzles & printables', 'sudoku-solver=Sudoku, word-search-maker=Word search, crossword-maker=Crossword, maze-generator=Maze, bingo-card-generator=Bingo cards'),
      group('science', 'Chemistry', 'periodic-table=Periodic table, element-lookup=Element lookup, molar-mass-calculator=Molar mass, equation-balancer=Balance equations, dilution-calculator=Dilution (C1V1 = C2V2), molarity-calculator=Molarity, ideal-gas-calculator=Ideal gas law, half-life-calculator=Half-life'),
      group('physics', 'Physics', 'suvat-calculator=SUVAT, speed-distance-time=Speed and distance, projectile-motion=Projectile motion, density-calculator=Density'),
      group('electronics', 'Electronics', 'ohms-law=Ohm\'s law, resistor-color-code=Resistor colour code, led-resistor=LED resistor, voltage-drop=Voltage drop and wire size, battery-life=Battery life'),
    ],
  },
  {
    slug: 'security', title: 'Security', heading: 'Security tools', glyph: 'KEY', category: 'security',
    blurb: 'Hashes, passwords, keys and encryption, from a secure random source.',
    verbs: 'Hashes · passwords · keys · tokens',
    featured: [{ id: 'password-generate', kicker: 'Most used', blurb: 'Strong random passwords, made on your device and never sent anywhere.' }, { id: 'hash-sha256', kicker: 'Exact hashes', blurb: 'The SHA-256 fingerprint of a text or file, to check it has not changed.' }],
    groups: [
      group('passwords', 'Passwords & secrets', 'password-strength-checker=Check a password, password-generate=Password, passphrase-generator=Passphrase, pin-generator=PIN, secret-generator=Secret key, random-string=Random string, random-hex=Random hex, random-base64=Random Base64, uuid-generate=UUID, totp-generator=TOTP code'),
      group('hashes', 'Hashes', 'hash-sha256=SHA-256, hash-sha512=SHA-512, hash-sha1=SHA-1, hash-md5=MD5, file-hash=Hash a file, sha256sums=SHA256SUMS lists'),
      group('keys', 'Keys & tokens', 'key-pair-generator=Key pair, rsa-key-generator=RSA key, ssh-key-generator=SSH key, pgp-key-generator=PGP key, jwt-decode=Decode a JWT, otpauth-qr=2FA QR code'),
      group('encrypt', 'Encrypt & hide', 'encrypt-text=Encrypt text, decrypt-text=Decrypt text, encrypt-file=Encrypt a file, decrypt-file=Decrypt a file, text-redactor=Redact text, exif-viewer=Read photo EXIF, rsa-encrypt=RSA encrypt and sign, pgp-encrypt=PGP encrypt, pgp-verify=PGP sign and verify, shamir-secret-sharing=Split a secret, steganography=Hide text in a picture'),
      group('phishing', 'Spot phishing', 'email-header-analyzer=Email headers, homoglyph-detector=Look-alike domains'),
      group('ciphers', 'Ciphers & puzzles', 'caesar-cipher=Caesar, vigenere-cipher=Vigenère, atbash-cipher=Atbash and substitution, xor-cipher=XOR, enigma-machine=Enigma machine, cipher-identifier=Which cipher?'),
    ],
  },
  {
    slug: 'design', title: 'Design', heading: 'Design tools', glyph: 'CLR', category: 'design',
    blurb: 'Colours, CSS effects, type scales, fonts and SVG.',
    verbs: 'Colours · gradients · CSS · fonts · icons',
    featured: [{ id: 'color-convert', kicker: 'Most used', blurb: 'Convert a colour between hex, RGB, HSL and more.' }, { id: 'contrast-checker', kicker: 'Accessibility', blurb: 'Check that text is readable on its background, to the WCAG standard.' }],
    groups: [
      group('colour', 'Colour', 'color-convert=Convert colours, palette-generator=Palette, contrast-checker=Contrast, gradient-generator=Gradient, mesh-gradient-generator=Mesh gradient, color-blindness-simulator=Colour-blindness, color-name-finder=Name a colour, css-color-names=CSS named colours, color-mixer=Mix two colours, tailwind-palette=50–950 scale, accessible-palette=Accessible pairs'),
      group('css', 'CSS effects', 'css-shadow=Box shadow, border-radius=Border radius, text-shadow-generator=Text shadow, css-button-generator=Button, glassmorphism-generator=Glassmorphism, neumorphism-generator=Neumorphism, neo-brutalism-generator=Neo-brutalism, css-blob-generator=Blob, pattern-generator=Pattern, css-noise-generator=Noise background, noise-texture-generator=Noise texture'),
      group('type', 'Type & spacing', 'type-scale=Type scale, clamp-generator=clamp(), px-to-rem=px to rem, viewport-calculator=Viewport units, spacing-calculator=Spacing scale, golden-ratio=Golden ratio, grid-calculator=Grid snap, font-pairing=Font pairing, font-inspector=Inspect a font'),
      group('svg', 'SVG', 'svg-tools=SVG viewer, svg-optimizer=Optimise SVG, svg-inspector=Inspect SVG, svg-to-png=SVG to PNG, svg-to-pdf=SVG to PDF, svg-wave-generator=Waves, svg-shape-divider=Section dividers, squircle-generator=Squircle'),
      group('brand', 'Icons, logos & fonts', 'icon-finder=Free icons, monogram-maker=Monogram, text-to-svg=Text to SVG paths, font-tester=Font tester, woff-to-ttf=WOFF / WOFF2 to TTF, ttf-to-woff2=TTF to WOFF2, otf-to-ttf=OTF to TTF, font-subsetter=Subset a font'),
      group('screens', 'Screens, devices & measuring', 'screen-size-reference=Device sizes, responsive-tester=Responsive preview, ruler=Screen ruler, protractor=Protractor, dead-pixel-test=Dead pixels, refresh-rate-test=Refresh rate, mouse-test=Mouse buttons, gamepad-tester=Gamepad tester'),
      group('print', 'Print & mockups', 'certificate-maker=Certificate, flyer-maker=Flyer or poster, t-shirt-mockup=T-shirt mockup'),
    ],
  },
  {
    slug: 'files', title: 'Files', heading: 'File tools', glyph: 'ZIP', category: 'files',
    blurb: 'Zip and unzip, inspect, compare and rename files.',
    verbs: 'Zip · unzip · checksums · hex view',
    featured: [{ id: 'file-inspector', kicker: 'Most used', blurb: 'Find out what a file really is, whatever its name says.' }, { id: 'zip-extract', kicker: 'Archives', blurb: 'Open a ZIP file and save the files inside, without installing anything.' }],
    groups: [
      group('archives', 'Archives', 'zip-create=Make a ZIP, zip-extract=Unzip, zip-browser=List a ZIP, zip-password=Password ZIP, tar-extract=Open TAR.GZ, tar-create=Make TAR.GZ, gzip-tool=Gzip, xz-bz2-extract=Open XZ or BZ2, 7z-extract=Open 7Z or RAR, rar-to-zip=RAR to ZIP'),
      group('split', 'Split, join & test files', 'file-splitter=Split a file, file-joiner=Join pieces, dummy-file-generator=Dummy file, file-to-base64=File to Base64'),
      group('inspect', 'Inspect', 'file-inspector=Inspect, file-type-detector=Detect the type, file-size-analyzer=Sizes, folder-inspector=Files by type, hex-dump=Hex view, apk-inspector=Inspect an app package'),
      group('compare', 'Compare & rename', 'file-compare=Compare, duplicate-files=Find duplicates, batch-rename=Rename many'),
      group('email', 'Email files', 'msg-viewer=Open an Outlook .msg, mbox-viewer=Open an MBOX'),
      group('ebooks', 'E-books & comics', 'epub-reader=Read an EPUB, epub-to-text=EPUB to text, txt-to-epub=Make an EPUB, markdown-to-epub=Markdown to EPUB, epub-metadata-editor=Edit EPUB details, ebook-converter=MOBI and FB2 to EPUB, comic-reader=Read a comic, cbz-to-pdf=Comic to PDF'),
      group('3d', '3D & CAD', 'model-viewer-3d=3D viewer, stl-to-obj=STL to OBJ, gltf-to-glb=glTF and GLB, stl-print-cost=Print cost, gcode-viewer=G-code, dxf-viewer=DXF to SVG, svg-to-dxf=SVG to DXF, svg-to-stl=SVG to STL, fbx-to-glb=FBX to GLB, step-viewer=STEP viewer, step-to-glb=STEP to GLB or STL, dwg-to-dxf=DWG to DXF'),
    ],
  },
  {
    slug: 'audio-video', title: 'Audio & video', heading: 'Audio and video tools', glyph: 'A/V', category: 'media',
    blurb: 'Trim, convert, compress and record sound and video on your device.',
    verbs: 'Record · trim · convert · compress · extract audio',
    featured: [{ id: 'voice-recorder', kicker: 'Recorder · in your browser', blurb: 'Record from your microphone and save the recording.' }, { id: 'video-compress', kicker: 'Most used', blurb: 'Shrink a video to share or upload, keeping it watchable.' }],
    groups: [
      group('record', 'Record', 'voice-recorder=Voice, screen-recorder=Screen, webcam-recorder=Webcam video, webcam-photo=Webcam photo, photo-booth=Photo booth'),
      group('convert', 'Convert', 'audio-converter=Convert audio, video-converter=Convert video, extract-audio=Audio from video, video-to-gif=Video to GIF, video-to-webp=Video to WebP'),
      group('audio', 'Edit audio', 'audio-trimmer=Trim, audio-joiner=Join, audio-volume=Volume, audio-fade=Fade, normalize-audio=Normalize, remove-silence=Remove silence, audio-speed=Speed, audio-tempo=Tempo, audio-pitch=Pitch, reverse-audio=Reverse, stereo-to-mono=Channels, noise-reduction=Noise reduction, vocal-remover=Vocal remover'),
      group('video', 'Edit video', 'video-trim=Trim, video-compress=Compress, video-compress-to-size=To a size in MB, video-resize=Resize, video-crop=Crop, video-rotate=Rotate and flip, video-speed=Speed, mute-video=Mute, video-to-vertical=To vertical 9:16'),
      group('effects', 'Audio effects', 'audio-equalizer=Equalizer, audio-reverb-echo=Reverb and echo, voice-changer=Voice changer, 8d-audio=8D audio, audio-mix=Mix two tracks, audio-split=Split, audio-metadata-editor=Tags and cover art'),
      group('video-more', 'Video effects', 'video-split=Split, video-add-text=Add text, video-blur-region=Blur part, video-filters=Colour filters, video-fps=Frame rate, video-volume=Volume, audio-sync=Fix audio delay, video-denoise=Denoise, video-remove-metadata=Remove metadata'),
      group('make-video', 'Make videos', 'slideshow-maker=Slideshow, mp3-to-mp4=Audio with a picture, audiogram-maker=Audiogram, video-collage=Side by side, picture-in-picture=Picture in picture, boomerang-video=Boomerang'),
      group('subtitles', 'Subtitles', 'subtitle-editor=Editor, subtitle-converter=Convert, subtitle-shift=Fix timing, srt-to-text=To plain text, subtitle-merge=Two languages, extract-subtitles=From a video'),
      group('inspect', 'Inspect & frames', 'audio-inspector=Inspect audio, video-inspector=Inspect video, audio-waveform=Waveform, audio-spectrogram=Spectrogram, video-frames=Frames, video-thumbnails=Thumbnail sheet, gif-frames=GIF frames'),
      group('sound', 'Make sound', 'tone-generator=Tone, noise-generator=Noise, frequency-sweep=Sweep, binaural-beats=Binaural beats, dtmf-generator=Phone tones, metronome=Metronome, text-to-speech=Text to speech'),
      group('tune', 'Tune & notes', 'guitar-tuner=Guitar tuner, frequency-to-note=Frequency to note'),
      group('music', 'Play & learn music', 'virtual-piano=Piano, drum-machine=Drum machine, ear-trainer=Ear trainer, chord-finder=Chord finder, bpm-detector=BPM, key-detector=Song key, midi-to-wav=MIDI to WAV, midi-to-mp3=MIDI to MP3, audio-to-midi=Audio to MIDI'),
      group('test-sound', 'Test & measure', 'speaker-test=Speaker test, sound-meter=Sound meter, hearing-test=Hearing test, spectrum-analyzer=Spectrum analyser, bitrate-calculator=Bitrate calculator'),
    ],
  },
  {
    slug: 'social', title: 'Social', heading: 'Social media tools', glyph: 'SOC', category: 'social', minor: true,
    blurb: 'Write posts that fit, and size images for every platform.',
    verbs: 'Character limits · captions · threads · image sizes',
    featured: [{ id: 'social-image-resizer', kicker: 'Most used', blurb: 'Fit a picture to the right size for each social network.' }, { id: 'social-character-counter', kicker: 'Before you post', blurb: "Check a post against each network's length limit before you share it." }],
    groups: [
      group('write', 'Write posts', 'social-character-counter=Character limits, caption-formatter=Caption line breaks, hashtag-formatter=Hashtags, thread-splitter=Split a thread, whatsapp-text-formatter=WhatsApp formatting'),
      group('links', 'Links & numbers', 'whatsapp-link=WhatsApp link, youtube-timestamp-link=YouTube chapters, engagement-rate=Engagement rate'),
      group('make', 'Make posts', 'quote-card-maker=Quote card, carousel-maker=Text carousel, instagram-grid-preview=Grid preview, reels-safe-zone=Reels safe zones'),
      group('images', 'Size images', 'social-image-resizer=Any platform, instagram-post-image=Instagram post, instagram-story-image=Instagram story, linkedin-post-image=LinkedIn post, linkedin-banner-image=LinkedIn banner, x-post-image=X post, x-header-image=X header, youtube-thumbnail-image=YouTube thumbnail, youtube-banner-image=YouTube banner, og-image-maker=Open Graph, profile-picture-maker=Profile picture'),
    ],
  },
  {
    slug: 'business', title: 'Business', heading: 'Business tools', glyph: 'BIZ', category: 'business', minor: true,
    blurb: 'Invoices and letters, payroll and staff, start-up metrics, stock and cash, and payment codes.',
    verbs: 'Invoices · payroll · SaaS metrics · payment QR codes',
    featured: [{ id: 'invoice-generator', kicker: 'Most used', blurb: 'Fill in a clean invoice and save it as a PDF.' }, { id: 'profit-margin', kicker: 'Pricing', blurb: 'Work out margin, markup and price from cost and profit.' }],
    groups: [
      group('documents', 'Documents', 'invoice-generator=Invoice, invoice-hours=Timesheet invoice, bill-generator=Bill, proforma-invoice=Pro forma invoice, quote-generator=Quote, purchase-order=Purchase order, receipt-generator=Receipt, credit-note=Credit note, packing-slip=Packing slip, expense-report=Expense report, payslip-generator=Payslip, work-order=Work order, statement-of-account=Statement of account, payment-reminder=Payment reminder, offer-letter=Offer letter, letterhead-maker=Letterhead, label-maker=Labels, email-signature-generator=Email signature, business-card-maker=Business cards'),
      group('pricing', 'Pricing & pay', 'profit-margin=Profit margin, markup-calculator=Markup, break-even-calculator=Break-even, revenue-calculator=Revenue, commission-calculator=Commission, salary-calculator=Salary, freelance-rate-calculator=Freelance rate'),
      group('marketing', 'Marketing', 'roi-calculator=ROI, roas-calculator=ROAS, conversion-rate=Conversion rate, ctr-calculator=CTR, cpc-calculator=CPC, cpm-calculator=CPM, cpa-calculator=CPA and CPL, nps-calculator=NPS'),
      group('staff', 'Staff & payroll', 'gross-to-net-pay=Gross to net pay, employer-cost=True cost of an employee, pro-rata-salary=Pro rata salary, holiday-entitlement=Holiday entitlement, fte-calculator=FTE, meeting-cost=Meeting cost, mileage-log=Mileage log'),
      group('startup', 'Start-ups & SaaS', 'mrr-arr=MRR and ARR, churn-rate=Churn and retention, ltv-cac=LTV to CAC, burn-runway=Burn and runway, cap-table=Cap table, equity-split=Founder equity split'),
      group('operations', 'Stock & cash', 'inventory-turnover=Inventory turnover, reorder-point=Reorder point and EOQ, dso-calculator=DSO, late-fee-calculator=Late payment interest, cash-counter=Cash counter, sku-generator=SKU codes, incoterms-reference=Incoterms'),
      group('payments', 'Payment codes & IDs', 'sepa-qr=SEPA payment QR, swiss-qr-bill=Swiss QR-bill, bic-validator=BIC / SWIFT, routing-number-validator=ABA routing number, vat-number-format=EU VAT number, gstin-validator=GSTIN and PAN'),
    ],
  },
];

/** Jobs shown first on the home page. Ids may be tools, apps or aliases. */
export const COMMON_JOBS: { title: string; blurb: string; id: string }[] = [
  { title: 'Shrink images', blurb: 'Smaller files with a quality setting', id: 'image-compress' },
  { title: 'Merge PDFs', blurb: 'Combine files in the order you choose', id: 'pdf-merge' },
  { title: 'Format JSON', blurb: 'Indent, sort keys, catch errors', id: 'json-format' },
  { title: 'Convert images', blurb: 'PNG, JPG, WebP, AVIF in any direction', id: 'image-convert' },
  { title: 'Count words', blurb: 'Words, characters, lines and bytes', id: 'word-counter' },
  { title: 'Strong passwords', blurb: 'Random, from a secure source', id: 'password-generator' },
  { title: 'PDF to images', blurb: 'Every page as a PNG', id: 'pdf-to-png' },
  { title: 'Strip photo data', blurb: 'Remove GPS and camera details', id: 'exif-remover' },
];

/**
 * Tools that are quick and take no files but are still too slow, or too costly, to
 * run on every keystroke (key generation, encryption with key stretching, PDF output).
 * The website gives them a Run button instead of running them as you type.
 */
export const HEAVY = new Set([
  'rsa-key-generator', 'ssh-key-generator', 'key-pair-generator', 'encrypt-text', 'decrypt-text',
  'text-to-pdf', 'markdown-to-pdf', 'html-to-pdf', 'code-to-image', 'jwt-generator',
  'rsa-encrypt', 'pgp-encrypt', 'pgp-verify', 'pgp-key-generator', 'argon2-hash', 'scrypt-hash', 'pbkdf2-hash', 'htpasswd-generator', 'csr-generator', 'self-signed-cert',
  'grammar-checker', 'translator-offline', 'ip-geolocation-offline',
]);

interface Placement { section: Section; group: JobGroup; label: string }
const placements = new Map<string, Placement>();
for (const section of SECTIONS) {
  for (const entry of section.groups) {
    for (const item of entry.items) placements.set(item.id, { section, group: entry, label: item.label });
  }
}

/** Where a tool or app sits, or undefined if the taxonomy does not list it. */
export const placeOf = (id: string): Placement | undefined => placements.get(id);

export const sectionBySlug = (slug: string): Section | undefined => SECTIONS.find((section) => section.slug === slug);

/** Every id the taxonomy lists, in order, with repeats (the test checks there are none). */
export const listedIds = (): string[] => SECTIONS.flatMap((section) => section.groups.flatMap((entry) => entry.items.map((item) => item.id)));
