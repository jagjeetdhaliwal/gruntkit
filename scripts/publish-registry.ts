/**
 * Publishes server.json to the official MCP Registry (registry.modelcontextprotocol.io), so the listing
 * com.gruntkit/gruntkit names the version just released on npm. It runs by itself after `npm publish`
 * (package.json "postpublish"), and by hand with `npm run registry`.
 *
 * The Registry proves the name by a DNS TXT record on gruntkit.com ("v=MCPv1; k=ed25519; p=…", in Cloudflare),
 * signed with the private key kept outside the repository at ~/.config/mcp-publisher/gruntkit.key.hex (the PEM
 * beside it is the same key). It needs the mcp-publisher command (`brew install mcp-publisher`).
 *
 * The Registry checks that npm has the version and that its package.json names this server (mcpName), so the
 * script waits for npm to show the version first. A failure here does not undo the npm release: it says what to
 * run, and `npm run registry` publishes the listing later.
 *
 * The release itself has an entry in CHANGELOG.md, written before the version is raised (test/site-pages.test.ts
 * fails while package.json's version has none); the website's /changelog shows it once the site is deployed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const KEY = join(homedir(), '.config', 'mcp-publisher', 'gruntkit.key.hex');
const DOMAIN = 'gruntkit.com';
const REGISTRY = 'https://registry.modelcontextprotocol.io';

const server = JSON.parse(readFileSync('server.json', 'utf8')) as { name: string; version: string };
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { name: string; version: string };

function stop(problem: string): never {
  console.error(`\n*** MCP Registry NOT updated: ${problem}\n*** The npm release stands. Fix that, then run: npm run registry\n`);
  process.exit(1);
}

async function listed(): Promise<string[]> {
  // The server's own list of versions: a search for its name can answer from a stale cache.
  const answer = await fetch(`${REGISTRY}/v0/servers/${encodeURIComponent(server.name)}/versions`);
  if (answer.status === 404) return [];
  const body = (await answer.json()) as { servers?: { server: { name: string; version: string } }[] };
  return (body.servers ?? []).filter((each) => each.server.name === server.name).map((each) => each.server.version);
}

if (server.version !== pkg.version) stop(`server.json says ${server.version} but package.json says ${pkg.version}`);
if ((await listed()).includes(server.version)) {
  console.log(`MCP Registry already lists ${server.name} ${server.version}.`);
  process.exit(0);
}
try {
  execFileSync('mcp-publisher', ['--version'], { stdio: 'ignore' });
} catch {
  stop('the mcp-publisher command is missing (brew install mcp-publisher)');
}
if (!existsSync(KEY)) stop(`the signing key ${KEY} is missing (it is the key whose public half is in ${DOMAIN}'s TXT record)`);

// npm can take minutes to serve a version it has just accepted (0.6.1 took about nine), so this waits up to 15.
for (let tries = 0; ; tries += 1) {
  try {
    if (execFileSync('npm', ['view', `${pkg.name}@${pkg.version}`, 'version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === pkg.version) break;
  } catch { /* not there yet */ }
  if (tries >= 60) stop(`npm does not show ${pkg.name}@${pkg.version} yet`);
  if (tries === 0) console.log(`Waiting for npm to serve ${pkg.name}@${pkg.version}…`);
  await new Promise((done) => setTimeout(done, 15_000));
}

try {
  execFileSync('mcp-publisher', ['login', 'dns', '--domain', DOMAIN, '--private-key-file', KEY], { stdio: 'inherit' });
  execFileSync('mcp-publisher', ['publish'], { stdio: 'inherit' });
} catch {
  stop('mcp-publisher failed (its message is above)');
}
// The Registry's search can answer from before the publish for a little while.
for (let tries = 0; !(await listed()).includes(server.version); tries += 1) {
  if (tries >= 8) stop(`the Registry does not list ${server.version} after publishing`);
  await new Promise((done) => setTimeout(done, 15_000));
}
console.log(`MCP Registry now lists ${server.name} ${server.version}.`);
