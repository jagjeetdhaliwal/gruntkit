// Writes the documents that Cloudflare AI Search indexes for "Ask AI to pick a tool":
// one small markdown file per tool, browser app and alias, in search-docs/tools/.
// Each file is uploaded to R2 with a `tool_id` custom metadata field (an
// x-amz-meta-tool_id header), which web/worker.js reads back from search results.
// The folder also gets manifest.json (file → tool_id) and upload.sh, which uploads
// the files with that metadata through R2's S3-compatible API. See README.md,
// "AI search", for the one-time setup. This script makes no network requests.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { aliases } from '../src/aliases.ts';
import { examples } from '../src/examples/index.ts';
import { placeOf } from '../src/taxonomy.ts';
import { tools } from '../src/tools.ts';
import type { WebApp } from '../web/src/apps/types.ts';

const out = new URL('../search-docs/', import.meta.url);
const folder = new URL('tools/', out);

// The browser apps are only importable through Vite, as in scripts/prerender.ts.
const server = await createServer({ root: 'web', logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
let apps: WebApp[];
try {
  apps = ((await server.ssrLoadModule('/src/apps/index.ts')) as { apps: WebApp[] }).apps;
} finally {
  await server.close();
}

interface Doc { id: string; name: string; description: string; keywords: readonly string[]; aliases: string[]; examples: string[]; kind: string; opens?: string }

const docs: Doc[] = [];
const alsoCalled = (id: string) => aliases.filter((alias) => alias.target === id).map((alias) => alias.name);
for (const tool of tools) {
  docs.push({
    id: tool.id, name: tool.name, description: tool.description, keywords: tool.keywords, aliases: alsoCalled(tool.id), kind: 'tool',
    examples: (examples[tool.id] ?? []).map((example) => example.title).filter((title): title is string => Boolean(title)).slice(0, 8),
  });
}
for (const app of apps) docs.push({ id: app.id, name: app.name, description: app.description, keywords: app.keywords ?? [], aliases: alsoCalled(app.id), examples: [], kind: 'browser app' });
for (const alias of aliases) {
  docs.push({ id: alias.id, name: alias.name, description: alias.blurb, keywords: alias.keywords ?? [], aliases: [], examples: [], kind: alias.app ? 'browser app' : 'tool', opens: alias.target });
}

function markdown(doc: Doc): string {
  const place = placeOf(doc.opens ?? doc.id);
  const lines = [
    '---', `tool_id: ${doc.id}`, '---', '',
    `# ${doc.name}`, '',
    doc.description, '',
    `- Tool id: ${doc.id}${doc.opens ? ` (opens ${doc.opens})` : ''}`,
    `- Kind: ${doc.kind}`,
    place ? `- Section: ${place.section.title}, ${place.group.title}` : '',
    doc.keywords.length ? `- Keywords: ${doc.keywords.join(', ')}` : '',
    doc.aliases.length ? `- Also called: ${doc.aliases.join(', ')}` : '',
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '');
  while (lines.at(-1) === '') lines.pop();
  if (doc.examples.length) lines.push('', '## Examples', '', ...doc.examples.map((title) => `- ${title.charAt(0).toUpperCase()}${title.slice(1)}`));
  return lines.join('\n').replace(/\n+$/, '') + '\n';
}

rmSync(out, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const manifest: Record<string, string> = {};
for (const doc of docs) {
  const key = `tools/${doc.id}.md`;
  if (key in manifest) throw new Error(`build-search-docs: two documents for ${doc.id}`);
  manifest[key] = doc.id;
  writeFileSync(new URL(`${doc.id}.md`, folder), markdown(doc));
}
writeFileSync(new URL('manifest.json', out), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(new URL('upload.sh', out), `#!/usr/bin/env bash
# Uploads every document to the R2 bucket with its tool_id metadata, through R2's
# S3-compatible API with the AWS CLI. Needs R2 API credentials (an access key and
# secret for the bucket) in AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, and:
#   ACCOUNT_ID  your Cloudflare account id
#   BUCKET      the bucket AI Search reads (for example gruntkit-search)
# Run from this folder: bash upload.sh
set -euo pipefail
: "\${ACCOUNT_ID:?set ACCOUNT_ID}" "\${BUCKET:?set BUCKET}"
endpoint="https://\${ACCOUNT_ID}.r2.cloudflarestorage.com"
for file in tools/*.md; do
  id="$(basename "$file" .md)"
  aws s3 cp "$file" "s3://\${BUCKET}/$file" --endpoint-url "$endpoint" --region auto \\
    --content-type 'text/markdown; charset=utf-8' --metadata "tool_id=$id" --only-show-errors
done
echo "uploaded $(ls tools/*.md | wc -l | tr -d ' ') documents"
`);
console.log(`search-docs: ${docs.length} documents (${tools.length} tools, ${apps.length} apps, ${aliases.length} aliases) in search-docs/`);
