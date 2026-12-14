import { ToolError, type Engine } from '../../registry.ts';
import { toYaml } from '../data/yaml.ts';
import { shellWords } from './http-snippets.ts';

// docker run → Compose. Each option is read the way the Docker CLI reads it (short flags may be
// bundled, values may follow "=" or come as the next word), then written as the Compose
// Specification spells it. Options with no Compose equivalent are reported, never guessed.

type Service = Record<string, unknown>;

interface Context {
  service: Service;
  warnings: string[];
  /** Named volumes and networks the command uses: declared at the top level as external. */
  volumes: Set<string>;
  networks: Set<string>;
  /** Per-network settings from --network-alias, --ip and --ip6, applied once every option is read. */
  aliases: string[];
  ip: { ipv4_address?: string; ipv6_address?: string };
}

const list = (service: Service, key: string, value: unknown) => {
  ((service[key] ??= []) as unknown[]).push(value);
};
const map = (service: Service, key: string, name: string, value: unknown) => {
  ((service[key] ??= {}) as Record<string, unknown>)[name] = value;
};

const intValue = (option: string, value: string): number => {
  if (!/^-?\d+$/.test(value)) throw new ToolError(`${option} needs a whole number (got "${value}")`);
  return Number(value);
};

/** A named volume is a bare name; a bind mount starts with /, ., ~, a variable or a Windows drive (C:\ or C:/). */
const isNamedVolume = (source: string) => /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(source);
const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/;

function volume(ctx: Context, spec: string) {
  // C:\Users\me\app:/app is a bind mount: the drive letter is part of the host path, not a volume name.
  if (WINDOWS_DRIVE.test(spec)) {
    list(ctx.service, 'volumes', spec);
    return;
  }
  const [source] = spec.split(':');
  if (spec.includes(':') && source && isNamedVolume(source)) ctx.volumes.add(source);
  list(ctx.service, 'volumes', spec);
}

function mount(ctx: Context, spec: string) {
  const entry: Record<string, unknown> = {};
  const bind: Record<string, unknown> = {};
  const volumeOptions: Record<string, unknown> = {};
  const tmpfs: Record<string, unknown> = {};
  for (const part of spec.split(',')) {
    const at = part.indexOf('=');
    const key = (at < 0 ? part : part.slice(0, at)).trim();
    const value = at < 0 ? 'true' : part.slice(at + 1);
    if (key === 'type') entry.type = value;
    else if (key === 'source' || key === 'src') entry.source = value;
    else if (key === 'target' || key === 'destination' || key === 'dst') entry.target = value;
    else if (key === 'readonly' || key === 'ro') entry.read_only = value !== 'false' && value !== '0';
    else if (key === 'bind-propagation') bind.propagation = value;
    else if (key === 'volume-nocopy') volumeOptions.nocopy = value !== 'false' && value !== '0';
    else if (key === 'tmpfs-size') tmpfs.size = /^\d+$/.test(value) ? Number(value) : value;
    else if (key === 'tmpfs-mode') tmpfs.mode = /^[0-7]+$/.test(value) ? parseInt(value, 8) : value;
    else if (key === 'consistency') entry.consistency = value;
    else ctx.warnings.push(`--mount option "${key}" was left out: it has no Compose equivalent`);
  }
  entry.type ??= 'volume';
  if (!entry.target) throw new ToolError(`--mount ${spec} has no target`);
  if (Object.keys(bind).length) entry.bind = bind;
  if (Object.keys(volumeOptions).length) entry.volume = volumeOptions;
  if (Object.keys(tmpfs).length) entry.tmpfs = tmpfs;
  if (entry.type === 'volume' && typeof entry.source === 'string' && isNamedVolume(entry.source)) ctx.volumes.add(entry.source);
  // Keys in the order the Compose Specification lists them.
  const ordered = Object.fromEntries(['type', 'source', 'target', 'read_only', 'consistency', 'bind', 'volume', 'tmpfs'].filter((key) => key in entry).map((key) => [key, entry[key]]));
  list(ctx.service, 'volumes', ordered);
}

const RESTART = /^(no|always|unless-stopped|on-failure(:\d+)?)$/;

function healthcheck(ctx: Context, key: string, value: unknown) {
  const check = (ctx.service.healthcheck ??= {}) as Record<string, unknown>;
  check[key] = value;
}

function gpus(ctx: Context, value: string) {
  const device: Record<string, unknown> = { driver: 'nvidia' };
  const plain = value.replace(/^"|"$/g, '');
  if (plain === 'all') device.count = 'all';
  else if (/^\d+$/.test(plain)) device.count = Number(plain);
  else {
    for (const part of plain.split(',')) {
      const [key, setting = ''] = part.split('=');
      if (key === 'count') device.count = setting === 'all' ? 'all' : intValue('--gpus count', setting);
      else if (key === 'device') device.device_ids = setting.split(/[ ,]/).filter(Boolean);
      else if (key === 'driver') device.driver = setting;
      else if (key === 'capabilities') device.capabilities = setting.split(/[ ,]/).filter(Boolean);
      else throw new ToolError(`--gpus ${value}: unknown setting "${key}"`);
    }
  }
  device.capabilities ??= ['gpu'];
  ctx.service.deploy = { resources: { reservations: { devices: [device] } } };
}

type Handler = (ctx: Context, value: string, option: string) => void;

const to = (key: string): Handler => (ctx, value) => { ctx.service[key] = value; };
const toList = (key: string): Handler => (ctx, value) => list(ctx.service, key, value);
const toInt = (key: string): Handler => (ctx, value, option) => { ctx.service[key] = intValue(option, value); };
const toNumberOrText = (key: string): Handler => (ctx, value) => { ctx.service[key] = /^\d+(\.\d+)?$/.test(value) ? Number(value) : value; };
const pairTo = (key: string, label: string): Handler => (ctx, value, option) => {
  const at = value.indexOf('=');
  if (at < 1) throw new ToolError(`${option} needs ${label}=value (got "${value}")`);
  map(ctx.service, key, value.slice(0, at), value.slice(at + 1));
};
const flag = (key: string): Handler => (ctx, value) => { ctx.service[key] = value !== 'false'; };

/** Options that take a value. */
const VALUE: Record<string, Handler> = {
  '--name': to('container_name'),
  '--publish': toList('ports'),
  '--volume': volume,
  '--mount': mount,
  '--env': toList('environment'),
  '--env-file': toList('env_file'),
  '--restart': (ctx, value) => {
    if (!RESTART.test(value)) throw new ToolError(`--restart must be no, always, unless-stopped or on-failure[:max-retries] (got "${value}")`);
    ctx.service.restart = value;
  },
  '--network': (ctx, value) => {
    if (/^(host|none|bridge|default)$/.test(value) || /^(container|service):/.test(value)) ctx.service.network_mode = value;
    else ctx.networks.add(value);
  },
  '--network-alias': (ctx, value) => { ctx.aliases.push(value); },
  '--ip': (ctx, value) => { ctx.ip.ipv4_address = value; },
  '--ip6': (ctx, value) => { ctx.ip.ipv6_address = value; },
  '--entrypoint': to('entrypoint'),
  '--workdir': to('working_dir'),
  '--user': to('user'),
  '--hostname': to('hostname'),
  '--domainname': to('domainname'),
  '--mac-address': to('mac_address'),
  '--add-host': toList('extra_hosts'),
  '--dns': toList('dns'),
  '--dns-search': toList('dns_search'),
  '--dns-option': toList('dns_opt'),
  '--label': toList('labels'),
  '--label-file': toList('label_file'),
  '--annotation': pairTo('annotations', 'key'),
  '--cap-add': toList('cap_add'),
  '--cap-drop': toList('cap_drop'),
  '--security-opt': toList('security_opt'),
  '--device': toList('devices'),
  '--device-cgroup-rule': toList('device_cgroup_rules'),
  '--group-add': toList('group_add'),
  '--volumes-from': toList('volumes_from'),
  '--link': toList('links'),
  '--expose': toList('expose'),
  '--tmpfs': toList('tmpfs'),
  '--sysctl': toList('sysctls'),
  '--storage-opt': pairTo('storage_opt', 'option'),
  '--memory': to('mem_limit'),
  '--memory-reservation': to('mem_reservation'),
  '--memory-swap': to('memswap_limit'),
  '--memory-swappiness': toInt('mem_swappiness'),
  '--shm-size': to('shm_size'),
  '--cpus': toNumberOrText('cpus'),
  '--cpu-shares': toInt('cpu_shares'),
  '--cpu-period': toInt('cpu_period'),
  '--cpu-quota': toInt('cpu_quota'),
  '--cpu-rt-period': to('cpu_rt_period'),
  '--cpu-rt-runtime': to('cpu_rt_runtime'),
  '--cpuset-cpus': to('cpuset'),
  '--pids-limit': toInt('pids_limit'),
  '--oom-score-adj': toInt('oom_score_adj'),
  '--blkio-weight': (ctx, value, option) => { ctx.service.blkio_config = { weight: intValue(option, value) }; },
  '--ulimit': (ctx, value, option) => {
    const match = /^([a-z]+)=(-?\d+)(?::(-?\d+))?$/.exec(value);
    if (!match) throw new ToolError(`${option} needs name=soft[:hard] (got "${value}")`);
    map(ctx.service, 'ulimits', match[1]!, match[3] === undefined ? Number(match[2]) : { soft: Number(match[2]), hard: Number(match[3]) });
  },
  '--log-driver': (ctx, value) => { ctx.service.logging = { driver: value, ...(ctx.service.logging as object | undefined) }; },
  '--log-opt': (ctx, value, option) => {
    const at = value.indexOf('=');
    if (at < 1) throw new ToolError(`${option} needs key=value (got "${value}")`);
    const logging = (ctx.service.logging ??= {}) as Record<string, unknown>;
    ((logging.options ??= {}) as Record<string, string>)[value.slice(0, at)] = value.slice(at + 1);
  },
  '--health-cmd': (ctx, value) => healthcheck(ctx, 'test', ['CMD-SHELL', value]),
  '--health-interval': (ctx, value) => healthcheck(ctx, 'interval', value),
  '--health-timeout': (ctx, value) => healthcheck(ctx, 'timeout', value),
  '--health-retries': (ctx, value, option) => healthcheck(ctx, 'retries', intValue(option, value)),
  '--health-start-period': (ctx, value) => healthcheck(ctx, 'start_period', value),
  '--health-start-interval': (ctx, value) => healthcheck(ctx, 'start_interval', value),
  '--stop-signal': to('stop_signal'),
  '--stop-timeout': (ctx, value, option) => { ctx.service.stop_grace_period = `${intValue(option, value)}s`; },
  '--platform': to('platform'),
  '--pull': (ctx, value) => { ctx.service.pull_policy = value; },
  '--runtime': to('runtime'),
  '--ipc': to('ipc'),
  '--pid': to('pid'),
  '--uts': to('uts'),
  '--userns': to('userns_mode'),
  '--cgroupns': to('cgroup'),
  '--cgroup-parent': to('cgroup_parent'),
  '--isolation': to('isolation'),
  '--gpus': gpus,
};

/** Options without a value. */
const BOOLEAN: Record<string, Handler> = {
  '--interactive': flag('stdin_open'),
  '--tty': flag('tty'),
  '--privileged': flag('privileged'),
  '--read-only': flag('read_only'),
  '--init': flag('init'),
  '--oom-kill-disable': flag('oom_kill_disable'),
  '--no-healthcheck': (ctx, value) => { if (value !== 'false') ctx.service.healthcheck = { disable: true }; },
};

/** Options that make sense for docker run only; Compose has its own way (docker compose up -d) or none is needed. */
const IGNORED_BOOLEAN = new Set(['--detach', '--rm', '--quiet', '--sig-proxy', '--disable-content-trust', '--help']);
const IGNORED_VALUE = new Set(['--attach', '--detach-keys', '--cidfile']);
/** Real docker run options that Compose cannot express. */
const UNSUPPORTED_VALUE = new Set(['--blkio-weight-device', '--device-read-bps', '--device-read-iops', '--device-write-bps', '--device-write-iops', '--cpuset-mems', '--kernel-memory', '--link-local-ip', '--volume-driver']);
const UNSUPPORTED_BOOLEAN = new Set(['--publish-all']);

const SHORT: Record<string, string> = {
  p: '--publish', v: '--volume', e: '--env', w: '--workdir', u: '--user', h: '--hostname', l: '--label', m: '--memory', c: '--cpu-shares', a: '--attach',
  d: '--detach', i: '--interactive', t: '--tty', q: '--quiet', P: '--publish-all',
};
const LONG_ALIASES: Record<string, string> = { '--net': '--network', '--net-alias': '--network-alias' };

const takesValue = (option: string) => option in VALUE || IGNORED_VALUE.has(option) || UNSUPPORTED_VALUE.has(option);
const isBoolean = (option: string) => option in BOOLEAN || IGNORED_BOOLEAN.has(option) || UNSUPPORTED_BOOLEAN.has(option);

/** "ghcr.io/org/app:1.2" → "app": a lower-case name Compose accepts as a service key. */
function serviceName(image: string, containerName: unknown): string {
  const base = typeof containerName === 'string' ? containerName : image.replace(/[@:][^/]*$/, '').split('/').pop()!;
  return base.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^[^a-z0-9]+|-+$/g, '') || 'app';
}

function convertOne(words: string[], warnings: string[], volumes: Set<string>, networks: Set<string>): { name: string; service: Service } {
  const ctx: Context = { service: {}, warnings, volumes, networks: new Set(), aliases: [], ip: {} };
  const pending: [string, string, Handler][] = [];
  let image: string | undefined;
  let i = 0;
  const apply = (option: string, value: string | undefined) => {
    if (IGNORED_BOOLEAN.has(option) || IGNORED_VALUE.has(option)) return;
    if (UNSUPPORTED_BOOLEAN.has(option) || UNSUPPORTED_VALUE.has(option)) {
      warnings.push(`${option}${value === undefined ? '' : ` ${value}`} was left out: Compose has no equivalent`);
      return;
    }
    const handler = VALUE[option] ?? BOOLEAN[option]!;
    pending.push([option, value ?? 'true', handler]);
  };
  while (i < words.length) {
    const word = words[i]!;
    if (word === '--') { i++; image = words[i]; i++; break; }
    if (!word.startsWith('-') || word === '-') { image = word; i++; break; }
    if (word.startsWith('--')) {
      const at = word.indexOf('=');
      let option = at < 0 ? word : word.slice(0, at);
      option = LONG_ALIASES[option] ?? option;
      const inline = at < 0 ? undefined : word.slice(at + 1);
      if (takesValue(option)) {
        const value = inline ?? words[i + 1];
        if (value === undefined) throw new ToolError(`${option} needs a value`);
        apply(option, value);
        i += inline === undefined ? 2 : 1;
      } else if (isBoolean(option)) {
        if (inline !== undefined && inline !== 'true' && inline !== 'false') throw new ToolError(`${option} takes true or false (got "${inline}")`);
        apply(option, inline);
        i++;
      } else {
        throw new ToolError(`${option} is not a docker run option this tool knows; check the spelling or remove it`);
      }
      continue;
    }
    // Bundled short flags: -it, -dp 80:80, -p80:80, -e=A=1.
    let j = 1;
    i++;
    while (j < word.length) {
      const letter = word[j]!;
      const option = SHORT[letter];
      if (!option) throw new ToolError(`-${letter} is not a docker run option this tool knows`);
      if (takesValue(option)) {
        let value = word.slice(j + 1);
        if (value.startsWith('=')) value = value.slice(1);
        if (value === '') {
          value = words[i]!;
          if (value === undefined) throw new ToolError(`-${letter} needs a value`);
          i++;
        }
        apply(option, value);
        break;
      }
      apply(option, undefined);
      j++;
    }
  }
  if (!image) throw new ToolError('No image found: the command needs an image name after its options, as in docker run -p 80:80 nginx');
  const command = words.slice(i);

  ctx.service.image = image;
  for (const [option, value, handler] of pending) handler(ctx, value, option);
  if (command.length) ctx.service.command = command;

  // Networks: a list, or a map when an alias or fixed address goes with them.
  const custom = [...ctx.networks];
  const extras = ctx.aliases.length > 0 || Object.keys(ctx.ip).length > 0;
  if (extras && custom.length !== 1) warnings.push('--network-alias, --ip and --ip6 need exactly one user-defined --network; they were left out');
  if (custom.length) {
    ctx.service.networks = extras && custom.length === 1
      ? { [custom[0]!]: { ...(ctx.aliases.length ? { aliases: ctx.aliases } : {}), ...ctx.ip } }
      : custom;
    for (const name of custom) networks.add(name);
  }

  const order = ['image', 'container_name', 'hostname', 'domainname', 'entrypoint', 'command', 'working_dir', 'user', 'restart', 'stdin_open', 'tty', 'init', 'privileged', 'read_only',
    'ports', 'expose', 'volumes', 'volumes_from', 'tmpfs', 'environment', 'env_file', 'labels', 'label_file', 'annotations', 'network_mode', 'networks', 'links', 'extra_hosts', 'dns', 'dns_search', 'dns_opt', 'mac_address'];
  const service = Object.fromEntries([...order.filter((key) => key in ctx.service), ...Object.keys(ctx.service).filter((key) => !order.includes(key))].map((key) => [key, ctx.service[key]]));
  return { name: serviceName(image, ctx.service.container_name), service };
}

/** Find each docker run command in the words; "sudo", "docker container run" and "podman run" are accepted. */
function splitCommands(words: string[]): string[][] {
  const starts: [number, number][] = [];
  for (let i = 0; i < words.length; i++) {
    const offset = words[i] === 'sudo' ? 1 : 0;
    const program = words[i + offset];
    if (program !== 'docker' && program !== 'podman') continue;
    if (words[i + offset + 1] === 'run') starts.push([i, i + offset + 2]);
    else if (words[i + offset + 1] === 'container' && words[i + offset + 2] === 'run') starts.push([i, i + offset + 3]);
    else continue;
    i = starts.at(-1)![1] - 1;
  }
  if (starts.length === 0) throw new ToolError('No "docker run" command found; paste a command that starts with docker run');
  if (starts[0]![0] !== 0) throw new ToolError(`Unexpected text before docker run: "${words.slice(0, starts[0]![0]).join(' ')}"`);
  return starts.map(([, from], n) => words.slice(from, n + 1 < starts.length ? starts[n + 1]![0] : words.length));
}

export const dockerRunToCompose: Engine = {
  id: 'docker-run-to-compose',
  params: {
    input: { type: 'text', description: 'One or more docker run commands, one per line. A line ending in \\ (bash), ^ (Windows cmd) or a backtick (PowerShell) continues on the next line.', required: true },
  },
  run({ input }) {
    const words = shellWords(String(input).trim().replace(/^\$\s+/, ''), { program: 'docker run', variables: true });
    const warnings: string[] = [];
    const volumes = new Set<string>();
    const networks = new Set<string>();
    const services: Record<string, Service> = {};
    const containerNames = new Map<string, string>();
    for (const command of splitCommands(words)) {
      const { name, service } = convertOne(command, warnings, volumes, networks);
      // Docker refuses a second container with the same name, so Compose would fail to start both.
      const container = service.container_name;
      if (typeof container === 'string') {
        if (containerNames.has(container)) warnings.push(`two commands use --name ${container}; Docker cannot run two containers with one name, so give each its own container_name`);
        else containerNames.set(container, name);
      }
      let key = name;
      for (let n = 2; key in services; n++) key = `${name}-${n}`;
      services[key] = service;
    }
    const compose: Record<string, unknown> = { services };
    if (networks.size) compose.networks = Object.fromEntries([...networks].map((name) => [name, { external: true }]));
    if (volumes.size) compose.volumes = Object.fromEntries([...volumes].map((name) => [name, { external: true }]));
    const yaml = toYaml(compose);
    const text = warnings.length ? `${warnings.map((warning) => `# ${warning}`).join('\n')}\n${yaml}` : yaml;
    return { text, data: { compose, warnings } };
  },
};
