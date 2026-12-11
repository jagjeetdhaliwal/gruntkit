import { defineTool, type Tool } from '../registry.ts';
import { encodingConvert, mojibakeFix } from '../engines/textfix/encoding.ts';
import { folderTree, lineEndings, tabsSpaces } from '../engines/textfix/layout.ts';

export const textfixTools: Tool[] = [
  defineTool(encodingConvert, { id: 'encoding-converter', name: 'Text Encoding to UTF-8', category: 'text',
    description: 'Convert a text or CSV file from Windows-1252, Latin-1, Shift JIS, GBK or another legacy encoding to UTF-8, optionally with the byte order mark Excel needs.',
    keywords: ['convert to utf-8', 'character encoding', 'windows-1252', 'iso-8859-1', 'csv encoding excel', 'utf-8 bom', 'iconv'] }),
  defineTool(mojibakeFix, { id: 'mojibake-fixer', name: 'Fix Garbled Text (Mojibake)', category: 'text',
    description: 'Repair text where accents and symbols turned into sequences like Ã©, â€™ or Ã¼ because UTF-8 was read as Windows-1252, even when it happened twice.',
    keywords: ['mojibake', 'garbled characters', 'Ã©', 'â€™', 'fix encoding', 'utf-8 latin-1', 'weird characters'] }),
  defineTool(lineEndings, { id: 'line-ending-converter', name: 'Line Ending Converter (CRLF and LF)', category: 'text',
    description: 'Change line endings to LF (Unix, macOS), CRLF (Windows) or CR, report which kinds the text had, and add or remove the final newline.',
    keywords: ['crlf to lf', 'lf to crlf', 'dos2unix', 'unix2dos', 'line endings', 'windows line breaks', '^M'] }),
  defineTool(tabsSpaces, { id: 'tabs-to-spaces', name: 'Tabs to Spaces Converter', category: 'text',
    description: 'Turn tabs into spaces or indentation spaces into tabs, at a tab width of your choice, keeping columns aligned like expand and unexpand.',
    keywords: ['tabs to spaces', 'spaces to tabs', 'expand', 'unexpand', 'indentation', 'tab width'] }),
  defineTool(folderTree, { id: 'folder-tree', name: 'Folder Tree Diagram', category: 'text',
    description: 'Draw a folder structure like the tree command, with ├── and └── or plain ASCII, from a list of paths or an indented outline, for a README or docs.',
    keywords: ['folder tree', 'directory tree', 'tree command', 'project structure', 'file tree', 'ascii tree', 'readme'] }),
];
