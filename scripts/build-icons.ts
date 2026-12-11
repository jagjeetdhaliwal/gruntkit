// Builds src/data/lucide-icons.txt, the icon set behind the icon-finder tool, from the
// lucide-static npm package (ISC licence; see src/data/README.md). Download and unpack it:
//
//   curl -L -o lucide.tgz https://registry.npmjs.org/lucide-static/-/lucide-static-<version>.tgz
//   tar -xzf lucide.tgz
//   node scripts/build-icons.ts package [output file]
//
// One line per icon: name, a tab, its search tags joined by commas, a tab, and the SVG elements
// inside the icon's <svg> (24 x 24 grid, drawn with stroke="currentColor"), with whitespace removed.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [folder, output = new URL('../src/data/lucide-icons.txt', import.meta.url).pathname] = process.argv.slice(2);
if (!folder) {
  console.error('Usage: node scripts/build-icons.ts <unpacked lucide-static package folder> [output file]');
  process.exit(1);
}

const { version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { version: string };
const tags = JSON.parse(readFileSync(join(folder, 'tags.json'), 'utf8')) as Record<string, string[]>;
const lines: string[] = [];
for (const file of readdirSync(join(folder, 'icons')).filter((f) => f.endsWith('.svg')).sort()) {
  const name = file.slice(0, -4);
  const source = readFileSync(join(folder, 'icons', file), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const body = /<svg[\s\S]*?>([\s\S]*)<\/svg>/.exec(source)?.[1]?.replace(/\s*\n\s*/g, '').replace(/\s*\/>/g, '/>').trim();
  if (!body || /[\t\n]|<(?!\/?(path|circle|rect|line|ellipse|polyline|polygon)\b)/.test(body)) throw new Error(`${file}: unexpected content`);
  const words = (tags[name] ?? []).map((tag) => tag.replace(/[,\t\n]/g, ' ').trim()).filter(Boolean);
  lines.push(`${name}\t${words.join(',')}\t${body}`);
}
writeFileSync(output, `# Lucide ${version} (ISC licence, https://lucide.dev): ${lines.length} icons. Built by scripts/build-icons.ts; format in src/data/README.md.\n${lines.join('\n')}\n`);
console.log(`${lines.length} icons written to ${output}`);
