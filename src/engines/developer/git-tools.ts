import { ToolError, type Engine } from '../../registry.ts';
import { lines, wholeNumber } from './util.ts';

// ---------- .gitignore ----------

const IGNORE: Record<string, { title: string; aliases?: string[]; rules: string }> = {
  node: { title: 'Node.js', aliases: ['nodejs', 'javascript', 'js', 'typescript', 'ts', 'npm'], rules: 'node_modules/\nnpm-debug.log*\nyarn-debug.log*\nyarn-error.log*\n.pnpm-debug.log*\n.npm/\n.yarn/cache/\n.pnp.*\ndist/\nbuild/\ncoverage/\n.nyc_output/\n*.tsbuildinfo\n.eslintcache\n.env\n.env.*\n!.env.example' },
  python: { title: 'Python', aliases: ['py'], rules: '__pycache__/\n*.py[cod]\n*.egg-info/\n.eggs/\nbuild/\ndist/\n.venv/\nvenv/\n.pytest_cache/\n.mypy_cache/\n.ruff_cache/\n.tox/\n.coverage\nhtmlcov/\n.ipynb_checkpoints/\n.env' },
  java: { title: 'Java', aliases: ['maven', 'gradle', 'kotlin'], rules: '*.class\n*.jar\n*.war\n*.ear\nhs_err_pid*\ntarget/\nbuild/\n.gradle/\n!gradle/wrapper/gradle-wrapper.jar' },
  go: { title: 'Go', aliases: ['golang'], rules: '*.exe\n*.exe~\n*.dll\n*.so\n*.dylib\n*.test\n*.out\ngo.work\ngo.work.sum' },
  rust: { title: 'Rust', aliases: ['cargo'], rules: 'target/\n**/*.rs.bk' },
  ruby: { title: 'Ruby', aliases: ['rails'], rules: '*.gem\n.bundle/\nvendor/bundle/\nlog/\ntmp/\ncoverage/\n.byebug_history\n.env' },
  php: { title: 'PHP', aliases: ['composer', 'laravel'], rules: 'vendor/\n.phpunit.result.cache\n.env' },
  dotnet: { title: '.NET', aliases: ['csharp', 'c#', 'visualstudio'], rules: 'bin/\nobj/\n.vs/\n*.user\n*.suo\nTestResults/\n*.nupkg' },
  c: { title: 'C / C++', aliases: ['cpp', 'c++', 'cmake'], rules: '*.o\n*.obj\n*.a\n*.lib\n*.so\n*.dylib\n*.dll\n*.exe\n*.out\nCMakeCache.txt\nCMakeFiles/\ncmake-build-*/' },
  swift: { title: 'Swift / Xcode', aliases: ['xcode', 'ios'], rules: '.build/\nDerivedData/\nxcuserdata/\n*.xcuserstate\n*.ipa\n*.dSYM.zip\n*.dSYM' },
  terraform: { title: 'Terraform', aliases: ['tf'], rules: '.terraform/\n*.tfstate\n*.tfstate.*\ncrash.log\ncrash.*.log\n*.tfvars\n*.tfvars.json' },
  nextjs: { title: 'Next.js', aliases: ['next'], rules: '.next/\nout/\nnext-env.d.ts\n.vercel/' },
  macos: { title: 'macOS', aliases: ['mac', 'osx'], rules: '.DS_Store\n.AppleDouble\n.LSOverride\n._*\n.Spotlight-V100\n.Trashes' },
  windows: { title: 'Windows', aliases: ['win'], rules: 'Thumbs.db\nThumbs.db:encryptable\nehthumbs.db\n[Dd]esktop.ini\n$RECYCLE.BIN/\n*.lnk' },
  linux: { title: 'Linux', rules: '*~\n.fuse_hidden*\n.directory\n.Trash-*\n.nfs*' },
  vscode: { title: 'Visual Studio Code', aliases: ['code'], rules: '.vscode/*\n!.vscode/settings.json\n!.vscode/tasks.json\n!.vscode/launch.json\n!.vscode/extensions.json\n*.code-workspace\n.history/' },
  jetbrains: { title: 'JetBrains IDEs', aliases: ['idea', 'intellij', 'webstorm', 'pycharm'], rules: '.idea/\n*.iml\n*.iws\nout/' },
  vim: { title: 'Vim', rules: '[._]*.s[a-v][a-z]\n[._]*.sw[a-p]\n[._]s[a-rt-v][a-z]\n[._]ss[a-gi-z]\n[._]sw[a-p]\nSession.vim\ntags' },
};

function gitignore(input: string) {
  const names = input.split(/[\n,]+/).map((name) => name.trim().toLowerCase()).filter(Boolean);
  if (names.length === 0) throw new ToolError(`input is empty; list templates separated by commas or new lines. Available: ${Object.keys(IGNORE).join(', ')}`);
  const keys: string[] = [];
  for (const name of names) {
    const key = Object.keys(IGNORE).find((id) => id === name || IGNORE[id]!.aliases?.includes(name));
    if (!key) throw new ToolError(`No .gitignore template named "${name}". Available: ${Object.keys(IGNORE).join(', ')}`);
    if (!keys.includes(key)) keys.push(key);
  }
  // A rule an earlier template already gave is left out, so the file lists each pattern once.
  const seen = new Set<string>();
  const dropped: string[] = [];
  const sections = keys.map((key) => {
    const rules = IGNORE[key]!.rules.split('\n').filter((rule) => {
      if (!seen.has(rule)) return seen.add(rule);
      dropped.push(rule);
      return false;
    });
    return `# ${IGNORE[key]!.title}\n${rules.join('\n')}`;
  });
  const text = `${sections.join('\n\n')}\n`;
  const note = dropped.length ? `${dropped.length} rule${dropped.length === 1 ? '' : 's'} given by more than one template ${dropped.length === 1 ? 'is' : 'are'} listed once, under the first: ${[...new Set(dropped)].join(' ')}` : undefined;
  return { text, data: { templates: keys, duplicatesDropped: dropped.length, available: Object.keys(IGNORE) }, ...(note ? { note } : {}) };
}

// ---------- Conventional Commits 1.0.0 ----------

const COMMIT_TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'] as const;

function commit(args: Record<string, any>) {
  const description = (args.input as string).trim();
  if (description === '') throw new ToolError('input is empty; give a one-line description of the change, such as "add CSV export"');
  if (/[\r\n]/.test(description)) throw new ToolError('input is the one-line description but has a line break; keep it to one line and put the longer text in body');
  const scope = (args.scope as string).trim();
  if (/[()\s:!]/.test(scope)) throw new ToolError('scope must be a single word without spaces, parentheses, ":" or "!" (for example "parser")');
  const breakingText = (args.breakingDescription as string).trim();
  // A line break would end the footer and let the rest read as footers or body of its own.
  if (/[\r\n]/.test(breakingText)) throw new ToolError('breakingDescription must be one line; put the longer explanation in body');
  const footers = lines(args.footers);
  for (const footer of footers) {
    if (!/^(?:BREAKING CHANGE|[A-Za-z][A-Za-z0-9-]*)(?:: | #)\S/.test(footer)) throw new ToolError(`Footer "${footer}" is not "Token: value" or "Token #value" (use hyphens in the token, such as Reviewed-by: Ada)`);
  }
  // The spec makes a BREAKING CHANGE (or BREAKING-CHANGE) footer a breaking change on its own.
  const breakingFooter = footers.some((footer) => /^BREAKING[ -]CHANGE(?:: | #)/.test(footer));
  const breaking = Boolean(args.breaking) || breakingText !== '' || breakingFooter;
  const header = `${args.type}${scope ? `(${scope})` : ''}${breaking ? '!' : ''}: ${description}`;
  if (breakingText) footers.unshift(`BREAKING CHANGE: ${breakingText}`);
  const body = (args.body as string).trim();
  const message = [header, body, footers.join('\n')].filter(Boolean).join('\n\n');
  return { text: message, data: { message, header, headerLength: [...header].length, breaking } };
}

// ---------- branch names ----------

// Letters that accent folding leaves alone, and Cyrillic and Greek, spelled in Latin letters
// (Cyrillic as in BGN/PCGN, Greek as in ELOT 743, both simplified to plain a-z).
const LATIN: Record<string, string> = {
  ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ł: 'l', ı: 'i',
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  є: 'ye', і: 'i', ї: 'yi', ґ: 'g', ў: 'u', ј: 'j', љ: 'lj', њ: 'nj', ћ: 'c', ђ: 'dj', џ: 'dz',
  α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l', μ: 'm', ν: 'n', ξ: 'x', ο: 'o', π: 'p',
  ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'y', φ: 'f', χ: 'ch', ψ: 'ps', ω: 'o',
};

const slug = (text: string) => text.toLowerCase().replace(/[^\x00-\x7f]/g, (char) => LATIN[char] ?? LATIN[char.normalize('NFKD').replace(/\p{M}/gu, '')] ?? char)
  .normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function branch(args: Record<string, any>) {
  const max = wholeNumber(args.maxLength, 'maxLength', 10, 244);
  const type = slug(args.type);
  const issue = (args.issue as string).trim().replace(/^#/, '');
  if (!/^[A-Za-z0-9]*(?:-[A-Za-z0-9]+)*$/.test(issue)) throw new ToolError('issue must be an id such as 123 or PROJ-42 (letters, digits and hyphens)');
  const prefix = `${type ? `${type}/` : ''}${issue ? `${issue}-` : ''}`;
  let title = slug(args.input);
  if (title === '' && issue === '') {
    throw new ToolError(/[\p{L}\p{N}]/u.test(args.input)
      ? 'input has no Latin letters (a-z) or digits to build a branch name from, and branch names here use ASCII only; add an issue id (issue) or give an English title'
      : 'input has no letters or digits to build a branch name from');
  }
  const room = max - prefix.length;
  if (room < 1 && title !== '') throw new ToolError(`maxLength ${max} leaves no room for the title after "${prefix}"`);
  if (title.length > room) {
    const cut = title.slice(0, room);
    // Prefer to stop at a word boundary rather than mid-word.
    title = (title[room] === '-' || !cut.includes('-') ? cut : cut.slice(0, cut.lastIndexOf('-'))).replace(/-+$/, '');
  }
  const name = (prefix + title).replace(/-$/, '');
  return { text: name, data: { branch: name, command: `git switch -c ${name}` } };
}

// ---------- SemVer 2.0.0 ----------

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

export interface Version { major: bigint; minor: bigint; patch: bigint; prerelease: string[]; build: string[] }

export function parseVersion(text: string): Version {
  const trimmed = text.trim();
  const match = SEMVER.exec(trimmed.replace(/^v/, ''));
  if (!match) throw new ToolError(`"${trimmed}" is not a SemVer 2.0.0 version; expected MAJOR.MINOR.PATCH with optional -prerelease and +build, and no leading zeros (for example 1.4.0-rc.1)`);
  return { major: BigInt(match[1]!), minor: BigInt(match[2]!), patch: BigInt(match[3]!), prerelease: match[4]?.split('.') ?? [], build: match[5]?.split('.') ?? [] };
}

const format = (v: Version) => `${v.major}.${v.minor}.${v.patch}${v.prerelease.length ? `-${v.prerelease.join('.')}` : ''}${v.build.length ? `+${v.build.join('.')}` : ''}`;
const sign = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);

/** Precedence as defined in SemVer 2.0.0 section 11. Build metadata is ignored. */
export function compareVersions(a: Version, b: Version): number {
  const core = sign(a.major, b.major) || sign(a.minor, b.minor) || sign(a.patch, b.patch);
  if (core !== 0) return core;
  if (a.prerelease.length === 0 || b.prerelease.length === 0) return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length === 0 ? 1 : -1;
  for (let i = 0; i < Math.min(a.prerelease.length, b.prerelease.length); i++) {
    const [x, y] = [a.prerelease[i]!, b.prerelease[i]!];
    const [xn, yn] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    const order = xn && yn ? sign(BigInt(x), BigInt(y)) : xn ? -1 : yn ? 1 : x < y ? -1 : x > y ? 1 : 0;
    if (order !== 0) return order;
  }
  return Math.sign(a.prerelease.length - b.prerelease.length);
}

const RELEASES = ['major', 'minor', 'patch', 'premajor', 'preminor', 'prepatch', 'prerelease'] as const;
type Release = (typeof RELEASES)[number];

function bump(v: Version, release: Release, preid: string): Version {
  const pre = preid ? [preid, '0'] : ['0'];
  const wasPre = v.prerelease.length > 0;
  switch (release) {
    case 'major': return wasPre && v.minor === 0n && v.patch === 0n ? { ...v, prerelease: [], build: [] } : { major: v.major + 1n, minor: 0n, patch: 0n, prerelease: [], build: [] };
    case 'minor': return wasPre && v.patch === 0n ? { ...v, prerelease: [], build: [] } : { ...v, minor: v.minor + 1n, patch: 0n, prerelease: [], build: [] };
    case 'patch': return wasPre ? { ...v, prerelease: [], build: [] } : { ...v, patch: v.patch + 1n, prerelease: [], build: [] };
    case 'premajor': return { major: v.major + 1n, minor: 0n, patch: 0n, prerelease: pre, build: [] };
    case 'preminor': return { ...v, minor: v.minor + 1n, patch: 0n, prerelease: pre, build: [] };
    case 'prepatch': return { ...v, patch: v.patch + 1n, prerelease: pre, build: [] };
    case 'prerelease': {
      if (!wasPre) return { ...v, patch: v.patch + 1n, prerelease: pre, build: [] };
      const ids = [...v.prerelease];
      let i = ids.length - 1;
      while (i >= 0 && !/^\d+$/.test(ids[i]!)) i--;
      if (i >= 0) ids[i] = String(BigInt(ids[i]!) + 1n);
      else ids.push('0');
      if (preid && (ids[0] !== preid || !/^\d+$/.test(ids[1] ?? ''))) return { ...v, prerelease: [preid, '0'], build: [] };
      return { ...v, prerelease: ids, build: [] };
    }
  }
}

// ---------- GitHub URLs ----------

const NOT_OWNERS = new Set(['orgs', 'settings', 'marketplace', 'features', 'topics', 'search', 'notifications', 'login', 'join', 'sponsors', 'apps', 'about', 'pricing', 'explore', 'collections', 'enterprise', 'organizations', 'users', 'new', 'codespaces', 'pulls', 'issues']);

function github(input: string) {
  const raw = input.trim();
  const bad = (why: string): never => {
    throw new ToolError(`${why}. Expected a GitHub repository URL such as https://github.com/owner/repo/blob/main/README.md or git@github.com:owner/repo.git`);
  };
  let host: string;
  let path: string;
  let hash = '';
  const scp = /^(?:[\w.-]+@)?(github\.com):(?!\/\/)(.+)$/i.exec(raw);
  if (scp) [host, path] = [scp[1]!.toLowerCase(), scp[2]!];
  else {
    const text = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    if (!URL.canParse(text)) bad(`"${raw.slice(0, 80)}" is not a URL`);
    const url = new URL(text);
    [host, path, hash] = [url.hostname.toLowerCase().replace(/^www\./, ''), url.pathname, url.hash];
  }
  if (!['github.com', 'raw.githubusercontent.com'].includes(host)) bad(`Host "${host}" is not github.com or raw.githubusercontent.com`);
  let segments: string[];
  try {
    segments = path.split('/').filter(Boolean).map((segment) => decodeURIComponent(segment));
  } catch {
    return bad('The path has a malformed percent-escape');
  }
  const [owner, repoRaw, ...rest] = segments;
  if (!owner || !repoRaw) return bad('The URL has no owner/repository path');
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner) || NOT_OWNERS.has(owner.toLowerCase())) bad(`"${owner}" is not a GitHub user or organisation name`);
  const repo = rest.length === 0 && host === 'github.com' ? repoRaw.replace(/\.git$/, '') : repoRaw;
  if (!/^[A-Za-z0-9._-]+$/.test(repo) || repo === '.' || repo === '..') bad(`"${repo}" is not a GitHub repository name`);

  const data: Record<string, unknown> = { owner, repo, fullName: `${owner}/${repo}`, type: 'repository' };
  const refPath = (kind: string, parts: string[]) => {
    data.type = kind;
    if (parts[0] === 'refs' && (parts[1] === 'heads' || parts[1] === 'tags')) parts = parts.slice(2);
    if (parts.length === 0) return;
    data.ref = parts[0];
    data.path = parts.slice(1).join('/');
    // A branch name may contain "/", and the URL alone cannot say where it ends.
    data.refMayContinueIntoPath = parts.length > 1;
  };
  const number = (kind: string, value: string | undefined) => {
    if (!value || !/^\d+$/.test(value)) return false;
    data.type = kind;
    data.number = Number(value);
    return true;
  };
  if (host === 'raw.githubusercontent.com') {
    if (rest.length < 2) bad('A raw URL needs owner/repo/ref/path');
    refPath('raw', rest);
  } else if (rest.length > 0) {
    const [kind, ...more] = rest;
    if (kind === 'blob' || kind === 'tree' || kind === 'raw' || kind === 'blame' || kind === 'commits') refPath(kind === 'blob' ? 'file' : kind === 'tree' ? 'directory' : kind, more);
    else if (kind === 'commit' && more[0]) Object.assign(data, { type: 'commit', sha: more[0] });
    else if (kind === 'issues' && number('issue', more[0])) { /* set */ }
    else if (kind === 'pull' && number('pull-request', more[0])) { /* set */ }
    else if (kind === 'discussions' && number('discussion', more[0])) { /* set */ }
    else if (kind === 'actions' && more[0] === 'runs' && number('actions-run', more[1])) { /* set */ }
    else if (kind === 'releases' && more[0] === 'tag' && more.length > 1) Object.assign(data, { type: 'release', tag: more.slice(1).join('/') });
    else if (kind === 'compare' && more.length > 0 && more.join('/').includes('...')) {
      const [base, head] = more.join('/').split('...') as [string, string];
      Object.assign(data, { type: 'compare', base, head });
    } else Object.assign(data, { type: 'other', rest: rest.join('/') });
  }
  const lineMatch = /^#L(\d+)(?:C\d+)?(?:-L(\d+)(?:C\d+)?)?$/.exec(hash);
  if (lineMatch) Object.assign(data, { lineStart: Number(lineMatch[1]), lineEnd: Number(lineMatch[2] ?? lineMatch[1]) });
  Object.assign(data, { httpsUrl: `https://github.com/${owner}/${repo}`, cloneHttps: `https://github.com/${owner}/${repo}.git`, cloneSsh: `git@github.com:${owner}/${repo}.git` });
  return { text: Object.entries(data).map(([key, value]) => `${key}: ${value}`).join('\n'), data };
}

// ---------- engines ----------


const text = (description: string) => ({ type: 'text', description, required: true }) as const;

export const gitignoreEngine: Engine = {
  id: 'gitignore',
  params: { input: text(`Template names separated by commas or new lines. Available: ${Object.keys(IGNORE).join(', ')}.`) },
  run: ({ input }) => gitignore(input),
};

export const conventionalCommit: Engine = {
  id: 'conventional-commit',
  params: {
    input: { type: 'string', description: 'One-line description of the change.', required: true },
    type: { type: 'enum', values: COMMIT_TYPES, description: 'Commit type.', required: true, asWritten: true },
    scope: { type: 'string', description: 'Optional scope, shown in parentheses.', default: '' },
    body: { type: 'text', description: 'Optional longer explanation.', default: '' },
    breaking: { type: 'boolean', description: 'Mark as a breaking change with "!".', default: false },
    breakingDescription: { type: 'string', description: 'Adds a "BREAKING CHANGE: ..." footer (and the "!").', default: '' },
    footers: { type: 'text', description: 'Footers, one "Token: value" per line, such as "Refs: #123".', default: '' },
  },
  run: commit,
};

export const branchName: Engine = {
  id: 'git-branch-name',
  params: {
    input: text('Issue title or short description of the work.'),
    type: { type: 'string', description: 'Prefix before the slash, such as feature or fix.', default: '' },
    issue: { type: 'string', description: 'Issue id to put before the title, such as 123 or PROJ-42.', default: '' },
    maxLength: { type: 'number', description: 'Longest branch name allowed (10-244).', default: 60 },
  },
  run: branch,
};

export const semverParse: Engine = {
  id: 'semver-parse',
  params: { input: text('A version such as 1.4.0-rc.1+build.5 (a leading "v" is ignored).') },
  run({ input }) {
    const v = parseVersion(input);
    const data = {
      version: format(v), major: v.major.toString(), minor: v.minor.toString(), patch: v.patch.toString(),
      prerelease: v.prerelease, build: v.build, isPrerelease: v.prerelease.length > 0, isStable: v.major > 0n && v.prerelease.length === 0,
    };
    const out = [`version: ${data.version}`, `major: ${v.major}`, `minor: ${v.minor}`, `patch: ${v.patch}`, `prerelease: ${v.prerelease.join('.') || '(none)'}`, `build: ${v.build.join('.') || '(none)'}`, `stable: ${data.isStable}`];
    return { text: out.join('\n'), data };
  },
};

export const semverBump: Engine = {
  id: 'semver-bump',
  params: {
    input: text('The current version.'),
    release: { type: 'enum', values: ['all', ...RELEASES], description: 'Which increment to apply; all lists every one.', default: 'all' },
    preid: { type: 'string', description: 'Prerelease identifier for the pre* increments, such as rc or beta.', default: '' },
  },
  run({ input, release, preid: rawPreid }) {
    const v = parseVersion(input);
    const preid = (rawPreid as string).trim();
    if (preid && !/^\d*[a-zA-Z-][0-9a-zA-Z-]*$/.test(preid)) throw new ToolError('preid must be a non-numeric prerelease identifier of letters, digits and hyphens, such as "rc" or "beta"');
    if (release !== 'all') {
      const next = format(bump(v, release, preid));
      return { text: next, data: { from: format(v), release, version: next } };
    }
    const next = Object.fromEntries(RELEASES.map((kind) => [kind, format(bump(v, kind, preid))]));
    return { text: Object.entries(next).map(([kind, version]) => `${kind}: ${version}`).join('\n'), data: { from: format(v), next } };
  },
};

export const semverCompare: Engine = {
  id: 'semver-compare',
  params: { input: text('The first version.'), other: { type: 'string', description: 'The version to compare it against.', required: true } },
  run({ input, other }) {
    const [a, b] = [parseVersion(input), parseVersion(other)];
    const order = compareVersions(a, b);
    return { text: `${format(a)} ${order < 0 ? '<' : order > 0 ? '>' : '='} ${format(b)}`, data: { a: format(a), b: format(b), order } };
  },
};

export const semverSort: Engine = {
  id: 'semver-sort',
  params: { input: text('Versions, one per line.'), descending: { type: 'boolean', description: 'Sort from highest to lowest.', default: false } },
  run({ input, descending }) {
    // Order by the parsed version but print each line as written, so tags keep their "v".
    const versions = lines(input).map((line) => ({ text: line.trim(), version: parseVersion(line) }));
    if (versions.length === 0) throw new ToolError('input is empty; pass one version per line');
    versions.sort((a, b) => compareVersions(a.version, b.version) * (descending ? -1 : 1));
    const sorted = versions.map((entry) => entry.text);
    return { text: sorted.join('\n'), data: { versions: sorted, lowest: sorted[descending ? sorted.length - 1 : 0], highest: sorted[descending ? 0 : sorted.length - 1] } };
  },
};

export const githubUrl: Engine = {
  id: 'github-url',
  params: { input: text('A GitHub URL: repository, file, directory, issue, pull request, commit, release, compare, raw or SSH clone URL.') },
  run: ({ input }) => github(input),
};
