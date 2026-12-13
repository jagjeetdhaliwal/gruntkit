import { defineTool, type Tool } from '../registry.ts';
import { accessibilityCheck, mailtoBuild, tableGenerate, youtubeEmbed } from '../engines/webdev/markup.ts';
import { patchView } from '../engines/webdev/patch.ts';
import { badge, licenseGenerate, semverRange } from '../engines/webdev/project.ts';
import { xpathTest, xsltTransform } from '../engines/webdev/xml-tools.ts';

export const webdevTools: Tool[] = [
  // XML
  defineTool(xpathTest, { id: 'xpath-tester', name: 'XPath Tester', category: 'developer',
    description: 'Run an XPath 1.0 expression against XML and see every matched node (as XML, text or a path) or the number, string or boolean it returns. Names follow XPath 1.0 namespace rules: prefixes are those the document declares plus any you give, and an unprefixed name matches only elements in no namespace, so under xmlns="..." give that URI a prefix (or use *[local-name()="item"]).',
    keywords: ['xpath', 'xml query', 'xpath evaluator', 'select nodes', 'xml path', 'xpath 1.0'] }),
  defineTool(xsltTransform, { id: 'xslt-transformer', name: 'XSLT Transformer', category: 'developer',
    description: 'Transform XML with an XSLT 1.0 stylesheet into XML, HTML or text: templates, modes, sorting, variables, keys and numbering, all on your device.',
    keywords: ['xslt', 'xsl', 'xml transform', 'stylesheet', 'xml to html', 'xsltproc'] }),

  // Project files
  defineTool(patchView, { id: 'git-diff-viewer', name: 'Patch and Diff Viewer', category: 'developer',
    description: 'Read a git patch or unified diff file by file, with old and new line numbers and counts of added and removed lines, or save it as a side-by-side HTML page.',
    keywords: ['diff viewer', 'patch viewer', 'unified diff', 'git diff', 'diff2html', 'format-patch', 'side by side diff'] }),
  defineTool(licenseGenerate, { id: 'license-generator', name: 'Open Source Licence Generator', category: 'developer',
    description: 'Write a LICENSE file with your name and year: MIT, Apache 2.0, BSD, ISC, 0BSD, MPL 2.0, Unlicense or Boost; or a per-file header with an SPDX tag, or a comparison.',
    keywords: ['license', 'licence', 'mit license', 'apache license', 'open source license', 'spdx', 'license file', 'choose a license'] }),
  defineTool(badge, { id: 'badge-generator', name: 'README Badge Maker', category: 'developer',
    description: 'Make a static SVG badge (label and message, your colours, flat, square or large) for a README, with the Markdown and HTML to show it. Nothing is fetched.',
    keywords: ['readme badge', 'shield', 'status badge', 'svg badge', 'github badge', 'markdown badge'] }),
  defineTool(semverRange, { id: 'semver-range-checker', name: 'npm Version Range Checker', category: 'developer',
    description: 'See whether versions satisfy an npm range such as ^1.2, ~1.4.0, 1.x or >=2 <3, what the range means in plain comparators, and the highest version that matches.',
    keywords: ['semver range', 'caret range', 'tilde range', 'package.json version', 'satisfies', 'npm semver', 'version range'] }),

  // HTML snippets
  defineTool(tableGenerate, { id: 'html-table-generator', name: 'HTML Table Generator', category: 'developer', preset: { format: 'html' },
    description: 'Make an HTML table with a header row, caption and column alignment, from cells pasted from a spreadsheet or as a blank grid of any size.',
    keywords: ['html table', 'table generator', 'table maker', 'table code', 'spreadsheet to html'] }),
  defineTool(tableGenerate, { id: 'markdown-table-generator', name: 'Markdown Table Generator', category: 'developer', preset: { format: 'markdown', caption: '' },
    description: 'Make a Markdown table for a README or issue, with lined-up columns and alignment, from pasted cells or as a blank grid of any size.',
    keywords: ['markdown table', 'md table', 'github table', 'readme table', 'table generator'] }),
  defineTool(mailtoBuild, { id: 'mailto-generator', name: 'mailto: Link Builder', category: 'developer',
    description: 'Build a mailto: link with recipients, cc, bcc, subject and body correctly encoded (RFC 6068), with the HTML and Markdown to use it.',
    keywords: ['mailto', 'email link', 'mail link', 'mailto subject body', 'email href'] }),
  defineTool(youtubeEmbed, { id: 'youtube-embed-generator', name: 'YouTube Embed Code Builder', category: 'developer',
    description: 'Turn a YouTube link into embed code: start and end times, privacy-enhanced mode, autoplay, loop, captions and a responsive 16:9 frame.',
    keywords: ['youtube embed', 'embed video', 'iframe', 'youtube nocookie', 'youtube start time', 'responsive video'] }),
  defineTool(accessibilityCheck, { id: 'html-accessibility-check', name: 'HTML Accessibility Checker', category: 'developer',
    description: 'Check HTML for common accessibility problems: missing alt text, unlabelled fields and buttons, vague links, heading order, page language, zoom blocking, with WCAG references.',
    keywords: ['accessibility', 'a11y', 'wcag', 'alt text', 'aria', 'screen reader', 'accessibility audit', 'html checker'] }),
];
