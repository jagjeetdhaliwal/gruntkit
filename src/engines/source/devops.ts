import { ToolError, type Engine } from '../../registry.ts';
import { isObject } from '../data/json-tools.ts';
import { parseYaml, toYaml } from '../data/yaml.ts';

// Checks for Docker Compose files, Kubernetes manifests and GitHub Actions
// workflows, plus a Kubernetes manifest generator. The checks cover structure
// and the mistakes that most often break a deploy (wrong types, dangling
// references, bad formats); they are not the full published schemas.

/** `line`: the 1-based line of the input where the path's deepest key that could be found is written. */
export interface Finding { level: 'error' | 'warning'; path: string; message: string; line?: number }

class Report {
  findings: Finding[] = [];
  error(path: string, message: string) { this.findings.push({ level: 'error', path, message }); }
  warn(path: string, message: string) { this.findings.push({ level: 'warning', path, message }); }
  /** Give each finding the line its path points at, by `locate` (a path in, a line or undefined out). */
  locate(locate: (path: string) => number | undefined) {
    for (const f of this.findings) { const line = locate(f.path); if (line !== undefined) f.line = line; }
  }
  result(what: string, extra: Record<string, unknown> = {}) {
    const errors = this.findings.filter((f) => f.level === 'error');
    const warnings = this.findings.filter((f) => f.level === 'warning');
    const head = errors.length ? `invalid: ${errors.length} error${errors.length === 1 ? '' : 's'}` : 'valid';
    const tail = warnings.length ? `${errors.length ? ', ' : ' with '}${warnings.length} warning${warnings.length === 1 ? '' : 's'}` : '';
    const lines = this.findings.map((f) => `${f.level === 'error' ? 'error  ' : 'warning'} ${f.path}: ${f.message}${f.line ? ` (line ${f.line})` : ''}`);
    return { text: `${head}${tail} (${what})${lines.length ? `\n${lines.join('\n')}` : ''}`, data: { valid: errors.length === 0, errors: errors.length, warnings: warnings.length, findings: this.findings, ...extra } };
  }
}

/**
 * The 1-based line in block-style YAML where a finding's path (services.web.ports[0],
 * jobs.test.steps[6].run) is written, found by reading keys and "- " items by their indentation.
 * `first` is the index of the document's first line in `lines`. Each step takes the longest key
 * the rest of the path starts with, so keys holding dots still match. Where a step cannot be
 * found (a flow-style [a, b] list, a key brought in by an alias) the line of the last step found
 * is given; with no step found, undefined.
 */
function lineOfPath(lines: readonly string[], path: string, first = 0, last = lines.length): number | undefined {
  const text = lines.slice(0, last);
  const indent = (line: string) => /^ */.exec(line)![0].length;
  const content = (line: string) => line.trim() !== '' && !line.trim().startsWith('#');
  let from = first;
  let to = last;
  let found: number | undefined;
  let rest = path;
  while (rest) {
    // The children of the block from..to sit at the indent of its first content line.
    let start = from;
    while (start < to && !content(text[start]!)) start++;
    if (start >= to) break;
    const childIndent = indent(text[start]!);
    const index = /^\[(\d+)\]/.exec(rest);
    let at = -1;
    let step = '';
    if (index) {
      let n = Number(index[1]);
      for (let i = start; i < to; i++) {
        if (!content(text[i]!) || indent(text[i]!) !== childIndent) continue;
        if (!/^ *-( |$)/.test(text[i]!)) break;
        if (n-- === 0) { at = i; break; }
      }
      step = index[0];
    } else {
      for (let i = start; i < to; i++) {
        if (!content(text[i]!) || indent(text[i]!) !== childIndent) continue;
        const key = /^ *(?:"([^"]*)"|'([^']*)'|([^\s#'"][^:#]*?))[ \t]*:(?:[ \t]|$)/.exec(text[i]!);
        const name = key ? (key[1] ?? key[2] ?? key[3])! : undefined;
        if (name !== undefined && (rest === name || rest.startsWith(`${name}.`) || rest.startsWith(`${name}[`)) && name.length > step.length) { at = i; step = name; }
      }
    }
    if (at < 0) break;
    found = at;
    rest = rest.slice(step.length).replace(/^\./, '');
    // The value's block: the lines after it that are indented deeper (or, for a list written at
    // the key's own indent, its "- " lines). A "- key: value" item opens a mapping on its own line.
    const own = indent(text[at]!);
    let end = at + 1;
    const sameIndentList = !index && (() => { let j = at + 1; while (j < to && !content(text[j]!)) j++; return j < to && indent(text[j]!) === own && /^ *-( |$)/.test(text[j]!); })();
    while (end < to && (!content(text[end]!) || indent(text[end]!) > own || (sameIndentList && indent(text[end]!) === own && /^ *-( |$)/.test(text[end]!)))) end++;
    if (index) {
      text[at] = text[at]!.replace(/^( *)-( |$)/, '$1 $2');
      from = at;
    } else from = at + 1;
    to = end;
  }
  return found === undefined ? undefined : found + 1;
}

/** Read one or more YAML documents separated by --- lines. */
export function yamlDocuments(input: string): unknown[] {
  const parts = input.replace(/\r\n?/g, '\n').split(/^---[ \t]*(?:#.*)?$/m);
  const docs: unknown[] = [];
  let line = 1;
  for (const part of parts) {
    if (part.replace(/#.*$/gm, '').trim()) {
      try {
        docs.push(parseYaml(part, { anchors: true }));
      } catch (error) {
        throw new ToolError(`${(error as Error).message.replace(/^YAML line (\d+)/, (_, n: string) => `YAML line ${Number(n) + line - 1}`)}`);
      }
    }
    line += part.split('\n').length;
  }
  return docs;
}

const typeName = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'a mapping' : typeof v === 'string' ? 'text' : `a ${typeof v}`);
const join = (path: string, key: string | number) => (typeof key === 'number' ? `${path}[${key}]` : path ? `${path}.${key}` : key);

/** Damerau-Levenshtein distance (optimal string alignment): edits, counting a swap of two neighbours as one. */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}

/**
 * The allowed key a mistyped one most likely meant: the same key written with other case or
 * separators, or else the one closest keys within 1 edit (keys of 5 letters or fewer) or 2 (longer).
 */
function nearestKey(key: string, allowed: readonly string[]): string | undefined {
  const bare = (s: string) => s.toLowerCase().replace(/[-_]/g, '');
  const same = allowed.find((a) => bare(a) === bare(key));
  if (same) return same;
  const limit = bare(key).length <= 3 ? 0 : bare(key).length <= 5 ? 1 : 2;
  let best: string[] = [];
  let bestDistance = limit + 1;
  for (const a of allowed) {
    const distance = editDistance(bare(key), bare(a));
    if (distance < bestDistance) { best = [a]; bestDistance = distance; } else if (distance === bestDistance) best.push(a);
  }
  // Two keys equally close: no single guess to offer.
  return best.length === 1 ? best[0] : undefined;
}

function unknownKeys(r: Report, value: Record<string, unknown>, path: string, allowed: readonly string[], what: string) {
  for (const key of Object.keys(value)) {
    if (key.startsWith('x-')) continue;
    if (!allowed.includes(key)) {
      const near = nearestKey(key, allowed);
      r.error(join(path, key), `"${key}" is not a ${what} key${near ? `; did you mean "${near}"?` : ''}`);
    }
  }
}

// ------------------------------------------------------------------ Compose

const COMPOSE_TOP = ['version', 'name', 'services', 'networks', 'volumes', 'configs', 'secrets', 'include', 'models'];
const SERVICE_KEYS = ['annotations', 'attach', 'blkio_config', 'build', 'cap_add', 'cap_drop', 'cgroup', 'cgroup_parent', 'command', 'configs', 'container_name', 'cpu_count', 'cpu_percent', 'cpu_period', 'cpu_quota', 'cpu_rt_period', 'cpu_rt_runtime', 'cpu_shares', 'cpus', 'cpuset', 'credential_spec', 'depends_on', 'deploy', 'develop', 'device_cgroup_rules', 'devices', 'dns', 'dns_opt', 'dns_search', 'domainname', 'driver_opts', 'entrypoint', 'env_file', 'environment', 'expose', 'extends', 'external_links', 'extra_hosts', 'gpus', 'group_add', 'healthcheck', 'hostname', 'image', 'init', 'ipc', 'isolation', 'labels', 'label_file', 'links', 'logging', 'mac_address', 'mem_limit', 'mem_reservation', 'mem_swappiness', 'memswap_limit', 'models', 'network_mode', 'networks', 'oom_kill_disable', 'oom_score_adj', 'pid', 'pids_limit', 'platform', 'ports', 'post_start', 'pre_stop', 'privileged', 'profiles', 'provider', 'pull_policy', 'read_only', 'restart', 'runtime', 'scale', 'secrets', 'security_opt', 'shm_size', 'stdin_open', 'stop_grace_period', 'stop_signal', 'storage_opt', 'sysctls', 'tmpfs', 'tty', 'ulimits', 'use_api_socket', 'user', 'userns_mode', 'uts', 'volumes', 'volumes_from', 'working_dir'];
const PORT = /^(?:(?:\[[0-9a-fA-F:.]+\]|\d+\.\d+\.\d+\.\d+):)?(?:(\d+)(?:-(\d+))?:)?(\d+)(?:-(\d+))?(?:\/(tcp|udp|sctp))?$/;

export function checkCompose(doc: unknown): Report {
  const r = new Report();
  if (!isObject(doc)) { r.error('(root)', `the file must be a mapping, not ${typeName(doc)}`); return r; }
  unknownKeys(r, doc, '', COMPOSE_TOP, 'top-level Compose');
  if ('version' in doc) r.warn('version', 'the version key is obsolete and ignored by Docker Compose v2; it can be removed');
  const services = doc.services;
  if (!isObject(services) || Object.keys(services).length === 0) { if (!doc.include) r.error('services', 'define at least one service under services:'); return r; }
  const named = (key: string) => (isObject(doc[key]) ? Object.keys(doc[key] as object) : []);
  const networks = named('networks');
  const volumes = named('volumes');
  const secrets = named('secrets');
  const configs = named('configs');
  const hostPorts = new Map<string, string>();
  const containerNames = new Map<string, string>();
  for (const [name, svc] of Object.entries(services)) {
    const p = `services.${name}`;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name)) r.error(p, 'a service name may hold only letters, digits, _ . and -, and must not start with a symbol');
    if (!isObject(svc)) { r.error(p, `a service must be a mapping, not ${typeName(svc)}`); continue; }
    unknownKeys(r, svc, p, SERVICE_KEYS, 'service');
    if (svc.image === undefined && svc.build === undefined && svc.extends === undefined && svc.provider === undefined) r.error(p, 'needs an image or a build');
    if (svc.image !== undefined && typeof svc.image !== 'string') r.error(`${p}.image`, 'must be text such as nginx:1.27');
    else if (typeof svc.image === 'string' && !/[:@]/.test(svc.image.split('/').at(-1)!)) r.warn(`${p}.image`, 'has no tag, so it pulls :latest, which can change under you; pin a version');
    if (svc.build !== undefined && typeof svc.build !== 'string' && !isObject(svc.build)) r.error(`${p}.build`, 'must be a path or a mapping with context:');
    if (svc.container_name !== undefined) {
      const c = String(svc.container_name);
      if (containerNames.has(c)) r.error(`${p}.container_name`, `"${c}" is also used by ${containerNames.get(c)}`);
      containerNames.set(c, name);
    }
    if (svc.restart !== undefined && !/^(no|always|unless-stopped|on-failure(:\d+)?)$/.test(String(svc.restart))) r.error(`${p}.restart`, 'must be no, always, on-failure[:max-retries] or unless-stopped (quote "no")');
    for (const key of ['command', 'entrypoint']) {
      const v = svc[key];
      if (v !== undefined && typeof v !== 'string' && !(Array.isArray(v) && v.every((x) => typeof x === 'string'))) r.error(`${p}.${key}`, 'must be text or a list of text');
    }
    if (svc.ports !== undefined) {
      if (!Array.isArray(svc.ports)) r.error(`${p}.ports`, 'must be a list');
      else svc.ports.forEach((port, i) => {
        const at = `${p}.ports[${i}]`;
        if (typeof port === 'number') { r.warn(at, 'write ports as quoted text ("8080:80"); YAML reads some unquoted values such as 22:22 as numbers in base 60'); return; }
        if (isObject(port)) { if (port.target === undefined) r.error(at, 'the long form needs target:'); return; }
        const m = typeof port === 'string' ? PORT.exec(port) : null;
        if (!m) { r.error(at, `"${String(port)}" is not a port mapping such as "8080:80" or "127.0.0.1:8080:80/tcp"`); return; }
        for (const n of [m[1], m[2], m[3], m[4]]) if (n && (Number(n) < 1 || Number(n) > 65535)) r.error(at, `${n} is not a port number (1-65535)`);
        if (m[1]) {
          const key = `${m[1]}/${m[5] ?? 'tcp'}`;
          if (hostPorts.has(key)) r.error(at, `host port ${m[1]} is already published by ${hostPorts.get(key)}`);
          hostPorts.set(key, name);
        }
      });
    }
    if (svc.environment !== undefined) {
      if (Array.isArray(svc.environment)) svc.environment.forEach((e, i) => { if (typeof e !== 'string' || !/^[^=\s]+(=|$)/.test(e)) r.error(`${p}.environment[${i}]`, 'list items must be KEY=value text'); });
      else if (isObject(svc.environment)) for (const [k, v] of Object.entries(svc.environment)) { if (isObject(v) || Array.isArray(v)) r.error(`${p}.environment.${k}`, 'must be text, a number, a boolean or empty'); }
      else r.error(`${p}.environment`, 'must be a list of KEY=value or a mapping');
    }
    const deps = svc.depends_on;
    const depNames = Array.isArray(deps) ? deps : isObject(deps) ? Object.keys(deps) : deps === undefined ? [] : (r.error(`${p}.depends_on`, 'must be a list or a mapping'), []);
    for (const dep of depNames) {
      if (typeof dep !== 'string') { r.error(`${p}.depends_on`, 'entries must be service names'); continue; }
      if (!(dep in services)) r.error(`${p}.depends_on`, `"${dep}" is not a service in this file`);
      if (dep === name) r.error(`${p}.depends_on`, 'a service cannot depend on itself');
      if (isObject(deps) && isObject(deps[dep])) {
        const cond = (deps[dep] as Record<string, unknown>).condition;
        if (cond !== undefined && !['service_started', 'service_healthy', 'service_completed_successfully'].includes(String(cond))) r.error(`${p}.depends_on.${dep}.condition`, 'must be service_started, service_healthy or service_completed_successfully');
        if (cond === 'service_healthy' && isObject(services[dep]) && !(services[dep] as Record<string, unknown>).healthcheck) r.warn(`${p}.depends_on.${dep}`, `waits for ${dep} to be healthy, but ${dep} has no healthcheck here (its image may define one)`);
      }
    }
    if (svc.networks !== undefined) {
      const list = Array.isArray(svc.networks) ? svc.networks : isObject(svc.networks) ? Object.keys(svc.networks) : [];
      for (const n of list) if (typeof n === 'string' && n !== 'default' && !networks.includes(n)) r.error(`${p}.networks`, `the network "${n}" is not defined under the top-level networks:`);
    }
    if (Array.isArray(svc.volumes)) svc.volumes.forEach((v, i) => {
      if (typeof v === 'string') {
        const source = v.split(':')[0]!;
        if (v.split(':').length > 1 && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(source) && !volumes.includes(source)) r.error(`${p}.volumes[${i}]`, `"${source}" looks like a named volume but is not defined under the top-level volumes: (use ./${source} for a folder)`);
      } else if (isObject(v)) { if (!v.target) r.error(`${p}.volumes[${i}]`, 'the long form needs target:'); }
      else r.error(`${p}.volumes[${i}]`, 'must be text such as data:/var/lib/data or a mapping');
    });
    for (const [key, defined] of [['secrets', secrets], ['configs', configs]] as const) {
      if (!Array.isArray(svc[key])) continue;
      for (const s of svc[key] as unknown[]) {
        const ref = typeof s === 'string' ? s : isObject(s) ? String(s.source) : '';
        if (ref && !defined.includes(ref)) r.error(`${p}.${key}`, `"${ref}" is not defined under the top-level ${key}:`);
      }
    }
    if (svc.healthcheck !== undefined && isObject(svc.healthcheck)) {
      const test = svc.healthcheck.test;
      if (Array.isArray(test) && !['NONE', 'CMD', 'CMD-SHELL'].includes(String(test[0]))) r.error(`${p}.healthcheck.test`, 'a list must start with CMD, CMD-SHELL or NONE');
    }
  }
  // depends_on cycles.
  const state = new Map<string, number>();
  const visit = (name: string, trail: string[]): void => {
    if (state.get(name) === 2) return;
    if (state.get(name) === 1) { r.error(`services.${name}.depends_on`, `services depend on each other in a loop: ${[...trail, name].join(' -> ')}`); return; }
    state.set(name, 1);
    const svc = services[name];
    const deps = isObject(svc) ? (Array.isArray(svc.depends_on) ? svc.depends_on : isObject(svc.depends_on) ? Object.keys(svc.depends_on) : []) : [];
    for (const d of deps) if (typeof d === 'string' && d in services && d !== name) visit(d, [...trail, name]);
    state.set(name, 2);
  };
  for (const name of Object.keys(services)) visit(name, []);
  for (const n of networks) if (!Object.values(services).some((s) => isObject(s) && (Array.isArray(s.networks) ? s.networks.includes(n) : isObject(s.networks) && n in s.networks))) r.warn(`networks.${n}`, 'is defined but no service uses it');
  return r;
}

export const composeValidate: Engine = {
  id: 'compose-validate',
  params: { input: { type: 'text', description: 'The docker-compose.yml (compose.yaml) file.', required: true } },
  run({ input }) {
    const docs = yamlDocuments(input);
    if (docs.length !== 1) throw new ToolError(docs.length ? 'A Compose file holds one YAML document; remove the extra --- sections' : '"input" is empty');
    const doc = docs[0];
    const services = isObject(doc) && isObject(doc.services) ? Object.keys(doc.services) : [];
    const r = checkCompose(doc);
    const lines = input.replace(/\r\n?/g, '\n').split('\n');
    r.locate((path) => lineOfPath(lines, path));
    return r.result(`${services.length} service${services.length === 1 ? '' : 's'}`, { services });
  },
};

// ------------------------------------------------------------------ Kubernetes

const API_VERSIONS: Record<string, string> = {
  Pod: 'v1', Service: 'v1', ConfigMap: 'v1', Secret: 'v1', Namespace: 'v1', PersistentVolumeClaim: 'v1', PersistentVolume: 'v1', ServiceAccount: 'v1', LimitRange: 'v1', ResourceQuota: 'v1', Endpoints: 'v1',
  Deployment: 'apps/v1', StatefulSet: 'apps/v1', DaemonSet: 'apps/v1', ReplicaSet: 'apps/v1', Job: 'batch/v1', CronJob: 'batch/v1',
  Ingress: 'networking.k8s.io/v1', IngressClass: 'networking.k8s.io/v1', NetworkPolicy: 'networking.k8s.io/v1', HorizontalPodAutoscaler: 'autoscaling/v2', PodDisruptionBudget: 'policy/v1',
  Role: 'rbac.authorization.k8s.io/v1', RoleBinding: 'rbac.authorization.k8s.io/v1', ClusterRole: 'rbac.authorization.k8s.io/v1', ClusterRoleBinding: 'rbac.authorization.k8s.io/v1', StorageClass: 'storage.k8s.io/v1',
};
const REMOVED: Record<string, string> = { 'extensions/v1beta1': '1.16/1.22', 'apps/v1beta1': '1.16', 'apps/v1beta2': '1.16', 'networking.k8s.io/v1beta1': '1.22', 'batch/v1beta1': '1.25', 'policy/v1beta1': '1.25', 'autoscaling/v2beta1': '1.25', 'autoscaling/v2beta2': '1.26', 'rbac.authorization.k8s.io/v1beta1': '1.22' };
const DNS_SUBDOMAIN = /^(?=.{1,253}$)[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
const DNS_LABEL = /^(?=.{1,63}$)[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const LABEL_VALUE = /^(([A-Za-z0-9][-A-Za-z0-9_.]{0,61})?[A-Za-z0-9])?$/;
const LABEL_KEY = /^(([a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*)\/)?[A-Za-z0-9]([-A-Za-z0-9_.]{0,61}[A-Za-z0-9])?$/;
const IANA_SVC_NAME = /^(?=.{1,15}$)(?=.*[a-z])[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
const isPortNumber = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 65535;
const CPU = /^(\d+(\.\d+)?|\d+m)$/;
const MEMORY = /^\d+(\.\d+)?(E|P|T|G|M|k|Ei|Pi|Ti|Gi|Mi|Ki)?$/;

function quantity(value: unknown, kind: 'cpu' | 'memory'): number | undefined {
  const s = String(value);
  if (kind === 'cpu') return CPU.test(s) ? (s.endsWith('m') ? Number(s.slice(0, -1)) / 1000 : Number(s)) : undefined;
  const m = /^(\d+(?:\.\d+)?)([A-Za-z]*)$/.exec(s);
  if (!m || !MEMORY.test(s)) return undefined;
  const units: Record<string, number> = { '': 1, k: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18, Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40, Pi: 2 ** 50, Ei: 2 ** 60 };
  return Number(m[1]) * units[m[2]!]!;
}

function checkLabels(r: Report, labels: unknown, path: string) {
  if (labels === undefined) return;
  if (!isObject(labels)) { r.error(path, 'must be a mapping of text'); return; }
  for (const [k, v] of Object.entries(labels)) {
    if (!LABEL_KEY.test(k)) r.error(`${path}.${k}`, 'is not a valid label key (63 characters at most, letters, digits, - _ . and an optional prefix/)');
    if (typeof v !== 'string') r.error(`${path}.${k}`, `label values must be text; quote ${JSON.stringify(v)}`);
    else if (!LABEL_VALUE.test(v)) r.error(`${path}.${k}`, `"${v}" is not a valid label value (63 characters at most, starting and ending with a letter or digit)`);
  }
}

/** `batch`: the pods of a Job or CronJob, which run to completion and so need no probes. */
function checkPodSpec(r: Report, spec: unknown, path: string, batch = false) {
  if (!isObject(spec)) { r.error(path, 'must be a mapping'); return; }
  const containers = spec.containers;
  if (!Array.isArray(containers) || containers.length === 0) { r.error(`${path}.containers`, 'needs at least one container'); return; }
  const names = new Set<string>();
  for (const list of ['initContainers', 'containers'] as const) {
    if (!Array.isArray(spec[list])) continue;
    (spec[list] as unknown[]).forEach((c, i) => {
      const p = `${path}.${list}[${i}]`;
      if (!isObject(c)) { r.error(p, 'must be a mapping'); return; }
      if (typeof c.name !== 'string' || !DNS_LABEL.test(c.name)) r.error(`${p}.name`, 'needs a name: lowercase letters, digits and -, 63 characters at most');
      else if (names.has(c.name)) r.error(`${p}.name`, `"${c.name}" is used by two containers`);
      else names.add(c.name);
      if (typeof c.image !== 'string' || !c.image) r.error(`${p}.image`, 'is required');
      else if (!/[:@]/.test(c.image.split('/').at(-1)!) || c.image.endsWith(':latest')) r.warn(`${p}.image`, 'uses :latest (or no tag); pin a version so every node runs the same image');
      if (Array.isArray(c.ports)) c.ports.forEach((port, j) => {
        const pp = `${p}.ports[${j}]`;
        if (!isObject(port)) { r.error(pp, 'must be a mapping with containerPort:'); return; }
        if (!Number.isInteger(port.containerPort) || (port.containerPort as number) < 1 || (port.containerPort as number) > 65535) r.error(`${pp}.containerPort`, 'must be a whole number from 1 to 65535');
        if (port.protocol !== undefined && !['TCP', 'UDP', 'SCTP'].includes(String(port.protocol))) r.error(`${pp}.protocol`, 'must be TCP, UDP or SCTP (upper case)');
      });
      if (Array.isArray(c.env)) c.env.forEach((e, j) => {
        const pe = `${p}.env[${j}]`;
        if (!isObject(e) || typeof e.name !== 'string') { r.error(pe, 'needs name:'); return; }
        if (e.value !== undefined && typeof e.value !== 'string') r.error(`${pe}.value`, `must be text; quote it: value: "${String(e.value)}"`);
      });
      else if (c.env !== undefined) r.error(`${p}.env`, 'must be a list of name/value entries');
      const res = c.resources;
      if (isObject(res)) {
        for (const part of ['requests', 'limits'] as const) {
          if (!isObject(res[part])) continue;
          for (const kind of ['cpu', 'memory'] as const) {
            const v = (res[part] as Record<string, unknown>)[kind];
            if (v !== undefined && quantity(v, kind) === undefined) r.error(`${p}.resources.${part}.${kind}`, `"${String(v)}" is not a ${kind} quantity (${kind === 'cpu' ? '500m or 1.5' : '128Mi or 1Gi'})`);
          }
        }
        for (const kind of ['cpu', 'memory'] as const) {
          const req = isObject(res.requests) ? quantity(res.requests[kind], kind) : undefined;
          const lim = isObject(res.limits) ? quantity(res.limits[kind], kind) : undefined;
          if (req !== undefined && lim !== undefined && req > lim) r.error(`${p}.resources`, `the ${kind} request is larger than its limit`);
        }
        if (!isObject(res.limits) || res.limits.memory === undefined) r.warn(`${p}.resources`, 'has no memory limit');
      } else r.warn(p, 'sets no resources (requests and limits)');
      if (list === 'containers' && !batch && !c.readinessProbe && !c.livenessProbe) r.warn(p, 'has no readiness or liveness probe');
    });
  }
  if (spec.restartPolicy !== undefined && !['Always', 'OnFailure', 'Never'].includes(String(spec.restartPolicy))) r.error(`${path}.restartPolicy`, 'must be Always, OnFailure or Never');
}

export function checkManifest(r: Report, doc: unknown, at: string): void {
  if (!isObject(doc)) { r.error(at, `each document must be a mapping, not ${typeName(doc)}`); return; }
  const kind = doc.kind;
  const api = doc.apiVersion;
  if (typeof kind !== 'string') { r.error(`${at}.kind`, 'is required'); return; }
  if (typeof api !== 'string') r.error(`${at}.apiVersion`, 'is required');
  else if (REMOVED[api]) r.error(`${at}.apiVersion`, `${api} was removed in Kubernetes ${REMOVED[api]}${API_VERSIONS[kind] ? `; use ${API_VERSIONS[kind]}` : ''}`);
  else if (API_VERSIONS[kind] && API_VERSIONS[kind] !== api) r.error(`${at}.apiVersion`, `${kind} uses apiVersion ${API_VERSIONS[kind]}, not ${api}`);
  if (kind === 'List') { if (Array.isArray(doc.items)) doc.items.forEach((item, i) => checkManifest(r, item, `${at}.items[${i}]`)); return; }
  const meta = doc.metadata;
  const name = isObject(meta) ? meta.name : undefined;
  const p = `${at} ${kind}${typeof name === 'string' ? ` ${name}` : ''}`;
  if (!isObject(meta)) { r.error(`${p}.metadata`, 'is required'); return; }
  if (typeof name !== 'string' && typeof meta.generateName !== 'string') r.error(`${p}.metadata.name`, 'is required');
  else if (typeof name === 'string' && !DNS_SUBDOMAIN.test(name)) r.error(`${p}.metadata.name`, `"${name}" must be lowercase letters, digits, - and ., starting and ending with a letter or digit`);
  if (meta.namespace !== undefined && (typeof meta.namespace !== 'string' || !DNS_LABEL.test(meta.namespace))) r.error(`${p}.metadata.namespace`, 'must be a lowercase DNS label');
  checkLabels(r, meta.labels, `${p}.metadata.labels`);
  if (meta.annotations !== undefined && isObject(meta.annotations)) for (const [k, v] of Object.entries(meta.annotations)) if (typeof v !== 'string') r.error(`${p}.metadata.annotations.${k}`, 'annotation values must be text; quote it');
  const spec = doc.spec;
  if (['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet'].includes(kind)) {
    if (!isObject(spec)) { r.error(`${p}.spec`, 'is required'); return; }
    const selector = isObject(spec.selector) ? spec.selector.matchLabels : undefined;
    const template = isObject(spec.template) ? spec.template : undefined;
    if (!isObject(selector)) r.error(`${p}.spec.selector.matchLabels`, 'is required in apps/v1');
    if (!template) { r.error(`${p}.spec.template`, 'is required'); return; }
    const labels = isObject(template.metadata) ? template.metadata.labels : undefined;
    checkLabels(r, labels, `${p}.spec.template.metadata.labels`);
    if (isObject(selector)) for (const [k, v] of Object.entries(selector)) {
      if (!isObject(labels) || labels[k] !== v) r.error(`${p}.spec.selector.matchLabels.${k}`, `the pod template must carry the label ${k}: ${String(v)}, or the ${kind} selects no pods`);
    }
    if (spec.replicas !== undefined && !(Number.isInteger(spec.replicas) && (spec.replicas as number) >= 0)) r.error(`${p}.spec.replicas`, 'must be a whole number, 0 or more');
    if (kind === 'StatefulSet' && typeof spec.serviceName !== 'string' && spec.serviceName !== undefined) r.error(`${p}.spec.serviceName`, 'must be text');
    checkPodSpec(r, template.spec, `${p}.spec.template.spec`);
  } else if (kind === 'Pod') checkPodSpec(r, spec, `${p}.spec`);
  else if (kind === 'Job' || kind === 'CronJob') {
    const jobSpec = kind === 'CronJob' ? (isObject(spec) && isObject(spec.jobTemplate) ? spec.jobTemplate.spec : undefined) : spec;
    if (kind === 'CronJob') {
      const schedule = isObject(spec) ? spec.schedule : undefined;
      if (typeof schedule !== 'string' || !(/^@(yearly|annually|monthly|weekly|daily|midnight|hourly)$/.test(schedule) || schedule.trim().split(/\s+/).length === 5)) r.error(`${p}.spec.schedule`, 'must be a five-field cron expression such as "0 3 * * *"');
    }
    const tpl = isObject(jobSpec) && isObject(jobSpec.template) ? jobSpec.template : undefined;
    if (!tpl) { r.error(`${p}.spec${kind === 'CronJob' ? '.jobTemplate.spec' : ''}.template`, 'is required'); return; }
    const podSpec = tpl.spec;
    const podPath = `${p}.spec${kind === 'CronJob' ? '.jobTemplate.spec' : ''}.template.spec`;
    if (isObject(podSpec) && !['OnFailure', 'Never'].includes(String(podSpec.restartPolicy))) r.error(`${podPath}.restartPolicy`, 'a Job\'s pods need restartPolicy OnFailure or Never');
    checkPodSpec(r, podSpec, podPath, true);
  } else if (kind === 'Service') {
    if (!isObject(spec)) { r.error(`${p}.spec`, 'is required'); return; }
    if (spec.type !== undefined && !['ClusterIP', 'NodePort', 'LoadBalancer', 'ExternalName'].includes(String(spec.type))) r.error(`${p}.spec.type`, 'must be ClusterIP, NodePort, LoadBalancer or ExternalName');
    if (spec.type !== 'ExternalName') {
      if (!Array.isArray(spec.ports) || spec.ports.length === 0) r.error(`${p}.spec.ports`, 'needs at least one port');
      else spec.ports.forEach((port, i) => {
        if (!isObject(port) || !Number.isInteger(port.port)) { r.error(`${p}.spec.ports[${i}].port`, 'must be a whole number'); return; }
        if (!isPortNumber(port.port)) r.error(`${p}.spec.ports[${i}].port`, 'must be from 1 to 65535');
        const target = port.targetPort;
        if (target !== undefined && !(isPortNumber(target) || (typeof target === 'string' && IANA_SVC_NAME.test(target)))) {
          r.error(`${p}.spec.ports[${i}].targetPort`, 'must be a port number from 1 to 65535 or a named container port (15 characters at most: lowercase letters, digits and -)');
        }
        if (spec.ports && (spec.ports as unknown[]).length > 1 && !port.name) r.error(`${p}.spec.ports[${i}].name`, 'is required when a Service has more than one port');
        if (port.nodePort !== undefined && (!Number.isInteger(port.nodePort) || (port.nodePort as number) < 30000 || (port.nodePort as number) > 32767)) r.error(`${p}.spec.ports[${i}].nodePort`, 'must be from 30000 to 32767 (the default range)');
      });
      if (!isObject(spec.selector)) r.warn(`${p}.spec.selector`, 'has no selector, so no pods are added automatically');
      else checkLabels(r, spec.selector, `${p}.spec.selector`);
    }
  } else if (kind === 'ConfigMap') {
    for (const k of ['data'] as const) if (isObject(doc[k])) for (const [key, v] of Object.entries(doc[k] as object)) if (typeof v !== 'string') r.error(`${p}.data.${key}`, `ConfigMap values must be text; quote ${JSON.stringify(v)}`);
  } else if (kind === 'Secret') {
    if (isObject(doc.data)) for (const [key, v] of Object.entries(doc.data)) if (typeof v !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(v) || v.length % 4 !== 0) r.error(`${p}.data.${key}`, 'must be Base64; put plain text under stringData instead');
  } else if (kind === 'Ingress') {
    const rules = isObject(spec) ? spec.rules : undefined;
    if (Array.isArray(rules)) rules.forEach((rule, i) => {
      const paths = isObject(rule) && isObject(rule.http) ? rule.http.paths : undefined;
      if (Array.isArray(paths)) paths.forEach((pathRule, j) => {
        const pp = `${p}.spec.rules[${i}].http.paths[${j}]`;
        if (!isObject(pathRule)) return;
        if (!['Exact', 'Prefix', 'ImplementationSpecific'].includes(String(pathRule.pathType))) r.error(`${pp}.pathType`, 'is required in networking.k8s.io/v1: Exact, Prefix or ImplementationSpecific');
        if (pathRule.path !== undefined && (typeof pathRule.path !== 'string' || !pathRule.path.startsWith('/'))) r.error(`${pp}.path`, 'must be an absolute path starting with /');
        const backend = pathRule.backend;
        if (!isObject(backend) || !(isObject(backend.service) || isObject(backend.resource))) r.error(`${pp}.backend`, 'needs service: with name and port (the v1 shape)');
        else if (isObject(backend.service) && isObject(backend.service.port) && backend.service.port.number !== undefined && !isPortNumber(backend.service.port.number)) {
          r.error(`${pp}.backend.service.port.number`, 'must be from 1 to 65535');
        }
      });
    });
  }
}

export const k8sValidate: Engine = {
  id: 'k8s-validate',
  params: { input: { type: 'text', description: 'Kubernetes manifests in YAML; several documents may be separated by ---.', required: true } },
  run({ input }) {
    const docs = yamlDocuments(input);
    if (!docs.length) throw new ToolError('"input" is empty');
    const r = new Report();
    docs.forEach((doc, i) => checkManifest(r, doc, `doc ${i + 1}`));
    // Each document's lines, to find a path such as "doc 2 Service web.spec.ports[0]" in its own part of the input.
    const lines: string[] = input.replace(/\r\n?/g, '\n').split('\n');
    const ranges: [number, number][] = [];
    let begin = 0;
    lines.forEach((line, i) => {
      const separator = /^---[ \t]*(?:#.*)?$/.test(line);
      const end = separator ? i : i === lines.length - 1 ? i + 1 : -1;
      if (end < 0) return;
      if (lines.slice(begin, end).join('\n').replace(/#.*$/gm, '').trim()) ranges.push([begin, end]);
      begin = i + 1;
    });
    r.locate((path) => {
      const m = /^doc (\d+)/.exec(path);
      const doc = m ? docs[Number(m[1]) - 1] : undefined;
      const range = m ? ranges[Number(m[1]) - 1] : undefined;
      if (!range || !isObject(doc)) return undefined;
      let rest = path.slice(m![0].length);
      const name = isObject(doc.metadata) && typeof doc.metadata.name === 'string' ? ` ${doc.metadata.name}` : '';
      const label = ` ${String(doc.kind)}${name}`;
      if (rest.startsWith(label)) rest = rest.slice(label.length);
      if (!rest.startsWith('.')) return undefined;
      return lineOfPath(lines, rest.slice(1), range[0], range[1]);
    });
    const named = (v: unknown) => (typeof v === 'string' && v ? v : '?');
    const kinds = docs.map((d) => (isObject(d) ? `${named(d.kind)}/${isObject(d.metadata) ? named(d.metadata.name) : '?'}` : '?'));
    return r.result(`${docs.length} document${docs.length === 1 ? '' : 's'}: ${kinds.join(', ')}`, { documents: kinds });
  },
};

// ------------------------------------------------------------------ manifest generator

export const k8sGenerate: Engine = {
  id: 'k8s-generate',
  params: {
    name: { type: 'string', description: 'App name, used for the Deployment, Service and labels (lowercase, digits and -).', required: true },
    image: { type: 'string', description: 'Container image with a tag, such as nginx:1.27.', required: true },
    port: { type: 'number', description: 'Port the container listens on; 0 for none (no Service).', default: 80 },
    replicas: { type: 'number', description: 'Number of pods.', default: 2 },
    namespace: { type: 'string', description: 'Namespace; empty leaves it out.', default: '' },
    service: { type: 'enum', values: ['ClusterIP', 'NodePort', 'LoadBalancer', 'none'], default: 'ClusterIP', description: 'Service type to expose the pods, or none.' },
    env: { type: 'text', description: 'Environment variables, one NAME=value per line.', default: '' },
    cpuRequest: { type: 'string', description: 'CPU request such as 100m; empty leaves resources out.', default: '100m' },
    memoryLimit: { type: 'string', description: 'Memory request and limit such as 256Mi; empty leaves it out.', default: '256Mi' },
    ingressHost: { type: 'string', description: 'A host name such as app.example.com to add an Ingress; empty for none.', default: '' },
    probePath: { type: 'string', description: 'HTTP path for readiness and liveness probes, such as /healthz; empty for none.', default: '' },
  },
  run({ name, image, port, replicas, namespace, service, env, cpuRequest, memoryLimit, ingressHost, probePath }) {
    const app = String(name).trim();
    if (!DNS_LABEL.test(app)) throw new ToolError('name must be lowercase letters, digits and -, 63 characters at most');
    if (!String(image).trim() || /\s/.test(image)) throw new ToolError('image must be an image reference such as nginx:1.27');
    if (!Number.isInteger(replicas) || replicas < 0 || replicas > 1000) throw new ToolError('replicas must be a whole number from 0 to 1000');
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ToolError('port must be from 1 to 65535, or 0 for none');
    if (namespace && !DNS_LABEL.test(namespace)) throw new ToolError('namespace must be lowercase letters, digits and -');
    if (cpuRequest && !CPU.test(cpuRequest)) throw new ToolError('cpuRequest must be a CPU quantity such as 100m or 0.5');
    if (memoryLimit && !MEMORY.test(memoryLimit)) throw new ToolError('memoryLimit must be a memory quantity such as 256Mi');
    if (ingressHost && !/^(\*\.)?[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)+$/.test(ingressHost)) throw new ToolError('ingressHost must be a host name such as app.example.com');
    if (ingressHost && (service === 'none' || !port)) throw new ToolError('an Ingress needs a port and a Service');
    if (probePath && (!port || !probePath.startsWith('/'))) throw new ToolError('probePath needs a port and must start with /');
    const envList = String(env).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l, i) => {
      const eq = l.indexOf('=');
      if (eq <= 0 || !/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(l.slice(0, eq))) throw new ToolError(`env line ${i + 1}: write NAME=value`);
      // As in a .env file, one pair of matching quotes around the value only delimits it.
      const value = l.slice(eq + 1);
      return { name: l.slice(0, eq), value: /^(["']).*\1$/s.test(value) && value.length >= 2 ? value.slice(1, -1) : value };
    });
    const metadata = (extra: Record<string, unknown> = {}) => ({ name: app, ...(namespace ? { namespace } : {}), labels: { app }, ...extra });
    const container: Record<string, unknown> = { name: app, image: image.trim() };
    if (port) container.ports = [{ containerPort: port }];
    if (envList.length) container.env = envList;
    if (cpuRequest || memoryLimit) {
      container.resources = {
        requests: { ...(cpuRequest ? { cpu: cpuRequest } : {}), ...(memoryLimit ? { memory: memoryLimit } : {}) },
        ...(memoryLimit ? { limits: { memory: memoryLimit } } : {}),
      };
    }
    if (probePath) {
      container.readinessProbe = { httpGet: { path: probePath, port }, periodSeconds: 10 };
      container.livenessProbe = { httpGet: { path: probePath, port }, initialDelaySeconds: 10, periodSeconds: 20 };
    }
    const docs: unknown[] = [{
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: metadata(),
      spec: { replicas, selector: { matchLabels: { app } }, template: { metadata: { labels: { app } }, spec: { containers: [container] } } },
    }];
    if (port && service !== 'none') docs.push({ apiVersion: 'v1', kind: 'Service', metadata: metadata(), spec: { type: service, selector: { app }, ports: [{ port, targetPort: port, protocol: 'TCP' }] } });
    if (ingressHost) docs.push({
      apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: metadata(),
      spec: { rules: [{ host: ingressHost, http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: app, port: { number: port } } } }] } }] },
    });
    const text = docs.map((d) => toYaml(d)).join('\n---\n');
    // The generator's own output must pass the validator.
    const r = new Report();
    docs.forEach((d, i) => checkManifest(r, d, `doc ${i + 1}`));
    const errors = r.findings.filter((f) => f.level === 'error');
    if (errors.length) throw new ToolError(`Internal check failed: ${errors[0]!.message}`);
    const last = image.trim().split('/').at(-1)!;
    const untagged = !/[:@]/.test(last) || last.endsWith(':latest');
    return {
      text, data: { documents: docs.length },
      ...(untagged ? { note: `The image ${image.trim()} uses :latest (or no tag); pin a version, such as ${last.replace(/:latest$/, '')}:1.2.3, so every node runs the same image.` } : {}),
    };
  },
};

// ------------------------------------------------------------------ GitHub Actions

const EVENTS = new Set(['branch_protection_rule', 'check_run', 'check_suite', 'create', 'delete', 'deployment', 'deployment_status', 'discussion', 'discussion_comment', 'fork', 'gollum', 'issue_comment', 'issues', 'label', 'merge_group', 'milestone', 'page_build', 'project', 'project_card', 'project_column', 'public', 'pull_request', 'pull_request_comment', 'pull_request_review', 'pull_request_review_comment', 'pull_request_target', 'push', 'registry_package', 'release', 'repository_dispatch', 'schedule', 'status', 'watch', 'workflow_call', 'workflow_dispatch', 'workflow_run']);
const WORKFLOW_KEYS = ['name', 'run-name', 'on', 'permissions', 'env', 'defaults', 'concurrency', 'jobs'];
const JOB_KEYS = ['name', 'permissions', 'needs', 'if', 'runs-on', 'environment', 'concurrency', 'outputs', 'env', 'defaults', 'steps', 'timeout-minutes', 'strategy', 'continue-on-error', 'container', 'services', 'uses', 'with', 'secrets', 'snapshot'];
const CALLER_KEYS = ['name', 'permissions', 'needs', 'if', 'uses', 'with', 'secrets', 'strategy', 'concurrency'];
const STEP_KEYS = ['id', 'if', 'name', 'uses', 'run', 'working-directory', 'shell', 'with', 'env', 'continue-on-error', 'timeout-minutes'];
const PERMISSION_SCOPES = ['actions', 'attestations', 'checks', 'contents', 'deployments', 'discussions', 'id-token', 'issues', 'models', 'packages', 'pages', 'pull-requests', 'repository-projects', 'security-events', 'statuses'];

/**
 * An expression that reads text an outsider can choose (GitHub Security Lab, "Untrusted input"):
 * github.head_ref, and under github.event titles, bodies, commit messages, branch names and labels,
 * author names and e-mails, and wiki page names.
 */
const UNTRUSTED_IN_EXPRESSION = /\$\{\{[^}]*?\b(?:github\.head_ref\b|github\.event\.[\w.*[\]'"-]*?\b(?:title|body|message|page_name|head_branch|default_branch|label|head\.ref|author\.(?:email|name))\b)/;

function checkExpressions(r: Report, value: unknown, path: string) {
  if (typeof value === 'string') {
    const opens = (value.match(/\$\{\{/g) ?? []).length;
    const closes = (value.match(/\}\}/g) ?? []).length;
    if (opens > closes) r.error(path, 'a ${{ expression is never closed with }}');
  } else if (Array.isArray(value)) value.forEach((v, i) => checkExpressions(r, v, `${path}[${i}]`));
  else if (isObject(value)) for (const [k, v] of Object.entries(value)) checkExpressions(r, v, join(path, k));
}

function checkPermissions(r: Report, value: unknown, path: string) {
  if (value === undefined) return;
  if (typeof value === 'string') { if (!['read-all', 'write-all'].includes(value)) r.error(path, 'must be read-all, write-all or a mapping of scopes'); return; }
  if (!isObject(value)) { r.error(path, 'must be read-all, write-all or a mapping'); return; }
  for (const [k, v] of Object.entries(value)) {
    if (!PERMISSION_SCOPES.includes(k)) r.error(`${path}.${k}`, `"${k}" is not a permission scope`);
    else if (!['read', 'write', 'none'].includes(String(v)) || (k === 'id-token' && v === 'read')) r.error(`${path}.${k}`, k === 'id-token' ? 'must be write or none' : 'must be read, write or none');
  }
}

export function checkWorkflow(doc: unknown): Report {
  const r = new Report();
  if (!isObject(doc)) { r.error('(root)', 'a workflow must be a mapping'); return r; }
  unknownKeys(r, doc, '', WORKFLOW_KEYS, 'workflow');
  if (doc.on === undefined) {
    r.error('on', 'is required: the events that start the workflow');
  } else {
    const events = typeof doc.on === 'string' ? [doc.on] : Array.isArray(doc.on) ? doc.on : isObject(doc.on) ? Object.keys(doc.on) : [];
    if (!events.length) r.error('on', 'must name at least one event');
    for (const e of events) if (typeof e !== 'string' || !EVENTS.has(e)) r.error('on', `"${String(e)}" is not a workflow event`);
    if (isObject(doc.on)) {
      const sched = doc.on.schedule;
      if (sched !== undefined) {
        if (!Array.isArray(sched)) r.error('on.schedule', 'must be a list of - cron: "..." entries');
        else sched.forEach((s, i) => { if (!isObject(s) || typeof s.cron !== 'string' || s.cron.trim().split(/\s+/).length !== 5) r.error(`on.schedule[${i}]`, 'needs cron: with five fields, such as "0 6 * * 1"'); });
      }
      for (const ev of ['push', 'pull_request', 'pull_request_target']) {
        const filt = doc.on[ev];
        if (isObject(filt)) {
          if (filt.branches && filt['branches-ignore']) r.error(`on.${ev}`, 'cannot have both branches and branches-ignore');
          if (filt.paths && filt['paths-ignore']) r.error(`on.${ev}`, 'cannot have both paths and paths-ignore');
        }
      }
    }
  }
  checkPermissions(r, doc.permissions, 'permissions');
  const jobs = doc.jobs;
  if (!isObject(jobs) || !Object.keys(jobs).length) { r.error('jobs', 'define at least one job'); return r; }
  for (const [id, job] of Object.entries(jobs)) {
    const p = `jobs.${id}`;
    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(id)) r.error(p, 'a job id must start with a letter or _ and hold only letters, digits, - and _');
    if (!isObject(job)) { r.error(p, 'must be a mapping'); continue; }
    const caller = job.uses !== undefined;
    unknownKeys(r, job, p, caller ? CALLER_KEYS : JOB_KEYS, caller ? 'reusable-workflow job' : 'job');
    checkPermissions(r, job.permissions, `${p}.permissions`);
    const needs = typeof job.needs === 'string' ? [job.needs] : Array.isArray(job.needs) ? job.needs : [];
    for (const n of needs) if (typeof n !== 'string' || !(n in jobs)) r.error(`${p}.needs`, `"${String(n)}" is not a job in this workflow`);
    if (caller) {
      if (typeof job.uses !== 'string' || !/^(\.\/\.github\/workflows\/[^@]+\.ya?ml|[\w.-]+\/[\w.-]+\/\.github\/workflows\/[^@]+\.ya?ml@\S+)$/.test(job.uses)) r.error(`${p}.uses`, 'must be ./.github/workflows/file.yml or owner/repo/.github/workflows/file.yml@ref');
      continue;
    }
    if (job['runs-on'] === undefined) r.error(`${p}.runs-on`, 'is required');
    if (job['timeout-minutes'] !== undefined && typeof job['timeout-minutes'] !== 'number' && !/\$\{\{/.test(String(job['timeout-minutes']))) r.error(`${p}.timeout-minutes`, 'must be a number');
    if (isObject(job.strategy) && job.strategy.matrix !== undefined && !isObject(job.strategy.matrix) && !/\$\{\{/.test(String(job.strategy.matrix))) r.error(`${p}.strategy.matrix`, 'must be a mapping');
    if (!Array.isArray(job.steps) || !job.steps.length) { r.error(`${p}.steps`, 'a job needs at least one step'); continue; }
    const ids = new Set<string>();
    job.steps.forEach((step, i) => {
      const sp = `${p}.steps[${i}]`;
      if (!isObject(step)) { r.error(sp, 'must be a mapping'); return; }
      unknownKeys(r, step, sp, STEP_KEYS, 'step');
      if ((step.uses === undefined) === (step.run === undefined)) r.error(sp, 'needs exactly one of uses: or run:');
      if (typeof step.uses === 'string') {
        const u = step.uses;
        if (!/^(\.\/\S*|docker:\/\/\S+|[\w.-]+\/[\w./-]+@\S+)$/.test(u)) r.error(`${sp}.uses`, `"${u}" must be owner/repo@ref, ./path or docker://image`);
        else if (/@(main|master|HEAD|dev|develop)$/.test(u)) r.warn(`${sp}.uses`, `${u} follows a branch, so it can change without notice; pin a tag or commit SHA`);
        if (step.shell !== undefined || step['working-directory'] !== undefined) r.error(sp, 'shell and working-directory only apply to run: steps');
      }
      if (step.with !== undefined && step.uses === undefined) r.error(`${sp}.with`, 'only applies to uses: steps');
      if (typeof step.id === 'string') {
        if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(step.id)) r.error(`${sp}.id`, 'must start with a letter or _ and hold only letters, digits, - and _');
        if (ids.has(step.id)) r.error(`${sp}.id`, `"${step.id}" is used by two steps`);
        ids.add(step.id);
      }
      if (typeof step.run === 'string' && UNTRUSTED_IN_EXPRESSION.test(step.run)) r.warn(`${sp}.run`, 'puts event text (a title, body or branch name) straight into a shell script, where crafted text can run commands; pass it through env: instead');
    });
  }
  // needs cycles
  const state = new Map<string, number>();
  const visit = (id: string, trail: string[]): void => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) { r.error(`jobs.${id}.needs`, `jobs need each other in a loop: ${[...trail, id].join(' -> ')}`); return; }
    state.set(id, 1);
    const job = jobs[id];
    const needs = isObject(job) ? (typeof job.needs === 'string' ? [job.needs] : Array.isArray(job.needs) ? job.needs : []) : [];
    for (const n of needs) if (typeof n === 'string' && n in jobs) visit(n, [...trail, id]);
    state.set(id, 2);
  };
  for (const id of Object.keys(jobs)) visit(id, []);
  checkExpressions(r, doc, '');
  if (doc.permissions === undefined && !Object.values(jobs).some((j) => isObject(j) && j.permissions !== undefined)) r.warn('permissions', 'is not set, so the token gets the repository\'s default rights; set the least the workflow needs (such as contents: read)');
  return r;
}

export const actionsValidate: Engine = {
  id: 'actions-validate',
  params: { input: { type: 'text', description: 'A GitHub Actions workflow file (.github/workflows/*.yml).', required: true } },
  run({ input }) {
    const docs = yamlDocuments(input);
    if (docs.length !== 1) throw new ToolError(docs.length ? 'A workflow file holds one YAML document' : '"input" is empty');
    const doc = docs[0];
    const jobs = isObject(doc) && isObject(doc.jobs) ? Object.keys(doc.jobs) : [];
    const r = checkWorkflow(doc);
    const lines = input.replace(/\r\n?/g, '\n').split('\n');
    r.locate((path) => lineOfPath(lines, path));
    return r.result(`${jobs.length} job${jobs.length === 1 ? '' : 's'}`, { jobs });
  },
};
