import { ToolError, type Engine } from '../../registry.ts';

// Well-known and common ports. "IANA" marks an assignment in the IANA Service
// Name and Transport Protocol Port Number Registry; "common" marks a port a
// popular program uses by default without (or besides) an IANA assignment.

type Proto = 'tcp' | 'udp' | 'tcp/udp';
interface Port { port: number; proto: Proto; service: string; note: string; source: 'IANA' | 'common' }

const P = (port: number, proto: Proto, service: string, note: string, source: 'IANA' | 'common' = 'IANA'): Port => ({ port, proto, service, note, source });

export const PORTS: Port[] = [
  P(7, 'tcp/udp', 'echo', 'Echo protocol'),
  P(20, 'tcp', 'ftp-data', 'FTP data transfer (active mode)'),
  P(21, 'tcp', 'ftp', 'FTP control'),
  P(22, 'tcp', 'ssh', 'SSH, SFTP and scp'),
  P(23, 'tcp', 'telnet', 'Telnet (unencrypted)'),
  P(25, 'tcp', 'smtp', 'SMTP mail relay between servers'),
  P(53, 'tcp/udp', 'domain', 'DNS'),
  P(67, 'udp', 'bootps', 'DHCP / BOOTP server'),
  P(68, 'udp', 'bootpc', 'DHCP / BOOTP client'),
  P(69, 'udp', 'tftp', 'Trivial File Transfer Protocol'),
  P(80, 'tcp', 'http', 'HTTP'),
  P(88, 'tcp/udp', 'kerberos', 'Kerberos authentication'),
  P(110, 'tcp', 'pop3', 'POP3 mail retrieval'),
  P(111, 'tcp/udp', 'sunrpc', 'ONC RPC portmapper (rpcbind), used by NFS'),
  P(119, 'tcp', 'nntp', 'Usenet news (NNTP)'),
  P(123, 'udp', 'ntp', 'Network Time Protocol'),
  P(135, 'tcp/udp', 'epmap', 'Microsoft RPC endpoint mapper'),
  P(137, 'udp', 'netbios-ns', 'NetBIOS name service'),
  P(138, 'udp', 'netbios-dgm', 'NetBIOS datagram service'),
  P(139, 'tcp', 'netbios-ssn', 'NetBIOS session service (old SMB)'),
  P(143, 'tcp', 'imap', 'IMAP mail access'),
  P(161, 'udp', 'snmp', 'SNMP queries'),
  P(162, 'udp', 'snmptrap', 'SNMP traps'),
  P(179, 'tcp', 'bgp', 'Border Gateway Protocol'),
  P(389, 'tcp/udp', 'ldap', 'LDAP directory access'),
  P(443, 'tcp/udp', 'https', 'HTTPS (TCP) and HTTP/3 over QUIC (UDP)'),
  P(445, 'tcp', 'microsoft-ds', 'SMB file sharing over TCP'),
  P(465, 'tcp', 'submissions', 'SMTP message submission over implicit TLS'),
  P(500, 'udp', 'isakmp', 'IPsec IKE key exchange'),
  P(514, 'udp', 'syslog', 'Syslog'),
  P(515, 'tcp', 'printer', 'LPD line printer daemon'),
  P(546, 'udp', 'dhcpv6-client', 'DHCPv6 client'),
  P(547, 'udp', 'dhcpv6-server', 'DHCPv6 server'),
  P(554, 'tcp/udp', 'rtsp', 'Real Time Streaming Protocol'),
  P(587, 'tcp', 'submission', 'SMTP message submission (STARTTLS)'),
  P(631, 'tcp', 'ipp', 'Internet Printing Protocol (CUPS)'),
  P(636, 'tcp', 'ldaps', 'LDAP over TLS'),
  P(853, 'tcp/udp', 'domain-s', 'DNS over TLS (TCP) and over QUIC (UDP)'),
  P(873, 'tcp', 'rsync', 'rsync daemon'),
  P(993, 'tcp', 'imaps', 'IMAP over TLS'),
  P(995, 'tcp', 'pop3s', 'POP3 over TLS'),
  P(1080, 'tcp', 'socks', 'SOCKS proxy'),
  P(1194, 'tcp/udp', 'openvpn', 'OpenVPN'),
  P(1433, 'tcp', 'ms-sql-s', 'Microsoft SQL Server'),
  P(1434, 'udp', 'ms-sql-m', 'SQL Server Browser'),
  P(1521, 'tcp', 'oracle', 'Oracle Database listener', 'common'),
  P(1701, 'udp', 'l2tp', 'L2TP VPN'),
  P(1723, 'tcp', 'pptp', 'PPTP VPN'),
  P(1812, 'udp', 'radius', 'RADIUS authentication'),
  P(1813, 'udp', 'radius-acct', 'RADIUS accounting'),
  P(1883, 'tcp', 'mqtt', 'MQTT message broker'),
  P(1900, 'udp', 'ssdp', 'SSDP / UPnP discovery'),
  P(2049, 'tcp/udp', 'nfs', 'Network File System'),
  P(2181, 'tcp', 'zookeeper', 'Apache ZooKeeper client port', 'common'),
  P(2375, 'tcp', 'docker', 'Docker daemon API, unencrypted'),
  P(2376, 'tcp', 'docker-s', 'Docker daemon API over TLS'),
  P(2379, 'tcp', 'etcd-client', 'etcd client API'),
  P(2380, 'tcp', 'etcd-server', 'etcd peer traffic'),
  P(3000, 'tcp', 'dev server', 'Default for many development servers (Node/Express examples, Rails, Grafana, Create React App)', 'common'),
  P(3306, 'tcp', 'mysql', 'MySQL and MariaDB'),
  P(3389, 'tcp/udp', 'ms-wbt-server', 'Remote Desktop Protocol (RDP)'),
  P(3478, 'tcp/udp', 'stun', 'STUN and TURN for WebRTC'),
  P(4000, 'tcp', 'dev server', 'Jekyll and Phoenix development servers', 'common'),
  P(4200, 'tcp', 'dev server', 'Angular CLI development server', 'common'),
  P(4222, 'tcp', 'nats', 'NATS messaging client port', 'common'),
  P(4369, 'tcp', 'epmd', 'Erlang Port Mapper Daemon (RabbitMQ clustering)'),
  P(4500, 'udp', 'ipsec-nat-t', 'IPsec NAT traversal'),
  P(5000, 'tcp', 'dev server', 'Flask development server, Docker registry; AirPlay receiver on recent macOS', 'common'),
  P(5060, 'tcp/udp', 'sip', 'SIP signalling for VoIP'),
  P(5061, 'tcp', 'sips', 'SIP over TLS'),
  P(5173, 'tcp', 'vite', 'Vite development server', 'common'),
  P(5222, 'tcp', 'xmpp-client', 'XMPP (Jabber) client connections'),
  P(5269, 'tcp', 'xmpp-server', 'XMPP server-to-server'),
  P(5353, 'udp', 'mdns', 'Multicast DNS (Bonjour, Avahi)'),
  P(5432, 'tcp', 'postgresql', 'PostgreSQL'),
  P(5601, 'tcp', 'kibana', 'Kibana web interface', 'common'),
  P(5672, 'tcp', 'amqp', 'AMQP (RabbitMQ)'),
  P(5900, 'tcp', 'rfb', 'VNC remote desktop (display :0)'),
  P(6379, 'tcp', 'redis', 'Redis'),
  P(6443, 'tcp', 'kube-apiserver', 'Kubernetes API server', 'common'),
  P(6660, 'tcp', 'irc', 'IRC (6660-6669; 6667 is the usual one)', 'common'),
  P(6667, 'tcp', 'ircu', 'IRC'),
  P(6697, 'tcp', 'ircs-u', 'IRC over TLS'),
  P(7000, 'tcp', 'cassandra', 'Cassandra inter-node traffic; AirPlay on recent macOS', 'common'),
  P(8000, 'tcp', 'dev server', 'Django runserver, python -m http.server', 'common'),
  P(8080, 'tcp', 'http-alt', 'Alternative HTTP: proxies, Tomcat, Jenkins'),
  P(8443, 'tcp', 'https-alt', 'Alternative HTTPS (Tomcat, Kubernetes dashboards)', 'common'),
  P(8086, 'tcp', 'influxdb', 'InfluxDB HTTP API', 'common'),
  P(8125, 'udp', 'statsd', 'StatsD metrics', 'common'),
  P(8200, 'tcp', 'vault', 'HashiCorp Vault API', 'common'),
  P(8500, 'tcp', 'consul', 'HashiCorp Consul HTTP API', 'common'),
  P(8787, 'tcp', 'wrangler', 'Cloudflare Wrangler dev and RStudio Server', 'common'),
  P(8888, 'tcp', 'jupyter', 'Jupyter Notebook', 'common'),
  P(9000, 'tcp', 'php-fpm', 'PHP-FPM FastCGI, SonarQube, MinIO API', 'common'),
  P(9042, 'tcp', 'cassandra-cql', 'Cassandra CQL native protocol', 'common'),
  P(9090, 'tcp', 'prometheus', 'Prometheus server', 'common'),
  P(9092, 'tcp', 'kafka', 'Apache Kafka broker', 'common'),
  P(9093, 'tcp', 'alertmanager', 'Prometheus Alertmanager', 'common'),
  P(9100, 'tcp', 'node-exporter', 'Prometheus node exporter; also raw printing (JetDirect)', 'common'),
  P(9200, 'tcp', 'elasticsearch', 'Elasticsearch and OpenSearch REST API', 'common'),
  P(9300, 'tcp', 'elasticsearch-transport', 'Elasticsearch node-to-node transport', 'common'),
  P(9418, 'tcp', 'git', 'Git protocol (git://)'),
  P(9999, 'tcp', 'dev server', 'Assorted admin and debug consoles', 'common'),
  P(10250, 'tcp', 'kubelet', 'Kubernetes kubelet API', 'common'),
  P(11211, 'tcp/udp', 'memcache', 'Memcached'),
  P(15672, 'tcp', 'rabbitmq-management', 'RabbitMQ management web UI', 'common'),
  P(25565, 'tcp', 'minecraft', 'Minecraft Java Edition server', 'common'),
  P(27017, 'tcp', 'mongodb', 'MongoDB'),
  P(51820, 'udp', 'wireguard', 'WireGuard VPN', 'common'),
];

const ranges = [
  { from: 0, to: 1023, name: 'well-known (system) ports: binding needs root on Unix-like systems' },
  { from: 1024, to: 49151, name: 'registered (user) ports' },
  { from: 49152, to: 65535, name: 'dynamic and private (ephemeral) ports' },
];

const rangeOf = (port: number) => ranges.find((r) => port >= r.from && port <= r.to)!.name;

export const portReference: Engine = {
  id: 'port-reference',
  params: {
    input: { type: 'string', description: 'A port number (5432), a range (8000-8100), or words to search for (postgres, mail, vpn). Empty lists them all.', default: '' },
    protocol: { type: 'enum', values: ['any', 'tcp', 'udp'], description: 'Only ports used over this transport.', default: 'any' },
  },
  run({ input, protocol }) {
    const query = input.trim().toLowerCase();
    let found: Port[];
    let note = '';
    const single = /^\d+$/.test(query) ? Number(query) : null;
    const span = /^(\d+)\s*-\s*(\d+)$/.exec(query);
    if (single !== null || span) {
      const [from, to] = span ? [Number(span[1]), Number(span[2])] : [single!, single!];
      if (from > 65535 || to > 65535) throw new ToolError('Ports run from 0 to 65535; give a number or a range low-high');
      if (from > to) throw new ToolError(`The range starts at ${from} but ends at ${to}; put the lower number first (${to}-${from})`);
      found = PORTS.filter((p) => p.port >= from && p.port <= to);
      if (single !== null) note = `${single} is in the ${rangeOf(single)}.`;
    } else {
      const words: string[] = String(query).split(/\s+/).filter(Boolean);
      found = PORTS.filter((p) => words.every((w) => `${p.port} ${p.service} ${p.note}`.toLowerCase().includes(w)));
    }
    if (protocol !== 'any') found = found.filter((p) => p.proto.includes(protocol));
    const lines = found.map((p) => `${String(p.port).padEnd(5)}  ${p.proto.padEnd(7)}  ${p.service}: ${p.note}${p.source === 'common' ? ' (common use, not an IANA assignment)' : ''}`);
    const text = [lines.length ? lines.join('\n') : 'No port in this reference matches.', note].filter(Boolean).join('\n\n');
    return { text, data: { ports: found, ...(single !== null ? { range: rangeOf(single) } : {}) } };
  },
};
