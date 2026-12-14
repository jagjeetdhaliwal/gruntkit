import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { parsePlist } from '../config/formats.ts';
import { readZipDirectory, readZipEntry, type ZipEntry } from '../files/zip.ts';
import { describeSize, plural } from '../files/util.ts';
import { parseBinaryPlist } from './bplist.ts';

// Looks inside Android APKs (and AABs), iOS IPAs and Java JARs, which are all ZIP
// files: the app's identity and version, the permissions it asks for, its
// components, native code, and how it is signed. Nothing is installed or run.

// ----------------------------------------------------- Android binary XML

const RES_STRING_POOL = 0x0001;
const RES_XML_START_ELEMENT = 0x0102;
const RES_XML_END_ELEMENT = 0x0103;
const RES_XML_RESOURCE_MAP = 0x0180;

// Framework attribute resource IDs, for APKs whose attribute names were stripped.
const ATTR_IDS: Record<number, string> = {
  0x01010003: 'name', 0x01010001: 'label', 0x0101021b: 'versionCode', 0x0101021c: 'versionName', 0x0101020c: 'minSdkVersion',
  0x01010270: 'targetSdkVersion', 0x01010271: 'maxSdkVersion', 0x0101000f: 'debuggable', 0x01010280: 'allowBackup', 0x010104ec: 'usesCleartextTraffic',
  0x01010010: 'exported', 0x01010002: 'icon', 0x0101000e: 'enabled', 0x01010006: 'permission', 0x0101057a: 'required',
};

export interface XmlElement { name: string; attrs: Record<string, string>; children: XmlElement[] }

export function parseAxml(bytes: Uint8Array): XmlElement {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0, true) !== 0x0003) throw new ToolError('AndroidManifest.xml is not in Android binary XML format');
  let strings: string[] = [];
  let resourceIds: number[] = [];
  const root: XmlElement = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  let at = view.getUint16(2, true);
  while (at + 8 <= bytes.length) {
    const type = view.getUint16(at, true);
    const headerSize = view.getUint16(at + 2, true);
    const size = view.getUint32(at + 4, true);
    if (size < 8 || at + size > bytes.length) break;
    if (type === RES_STRING_POOL) {
      const count = view.getUint32(at + 8, true);
      const utf8 = (view.getUint32(at + 16, true) & 0x100) !== 0;
      const stringsStart = at + view.getUint32(at + 20, true);
      strings = Array.from({ length: count }, (_, i) => {
        let p = stringsStart + view.getUint32(at + headerSize + i * 4, true);
        if (utf8) {
          p += bytes[p]! & 0x80 ? 2 : 1; // character count
          let length = bytes[p]!;
          if (length & 0x80) { length = ((length & 0x7f) << 8) | bytes[p + 1]!; p += 2; } else p += 1;
          return new TextDecoder().decode(bytes.subarray(p, p + length));
        }
        let length = view.getUint16(p, true);
        if (length & 0x8000) { length = ((length & 0x7fff) << 16) | view.getUint16(p + 2, true); p += 4; } else p += 2;
        let s = '';
        for (let c = 0; c < length; c++) s += String.fromCharCode(view.getUint16(p + c * 2, true));
        return s;
      });
    } else if (type === RES_XML_RESOURCE_MAP) {
      resourceIds = Array.from({ length: (size - headerSize) / 4 }, (_, i) => view.getUint32(at + headerSize + i * 4, true));
    } else if (type === RES_XML_START_ELEMENT) {
      const ext = at + headerSize;
      const name = strings[view.getUint32(ext + 4, true)] ?? '?';
      const attrStart = view.getUint16(ext + 8, true);
      const attrSize = view.getUint16(ext + 10, true);
      const attrCount = view.getUint16(ext + 12, true);
      const attrs: Record<string, string> = {};
      for (let i = 0; i < attrCount; i++) {
        const a = ext + attrStart + i * attrSize;
        const nameIndex = view.getUint32(a + 4, true);
        let attrName = strings[nameIndex] ?? '';
        if (!attrName || !/^[A-Za-z]/.test(attrName)) attrName = ATTR_IDS[resourceIds[nameIndex] ?? -1] ?? `attr${nameIndex}`;
        const raw = view.getUint32(a + 8, true);
        const dataType = bytes[a + 15]!;
        const data = view.getUint32(a + 16, true);
        let value: string;
        if (raw !== 0xffffffff && strings[raw] !== undefined) value = strings[raw]!;
        else if (dataType === 0x03) value = strings[data] ?? '';
        else if (dataType === 0x12) value = data !== 0 ? 'true' : 'false';
        else if (dataType === 0x10) value = String(data | 0);
        else if (dataType === 0x11) value = `0x${data.toString(16)}`;
        else if (dataType === 0x01) value = `@0x${data.toString(16).padStart(8, '0')}`;
        else value = String(data);
        attrs[attrName] = value;
      }
      const element: XmlElement = { name, attrs, children: [] };
      stack[stack.length - 1]!.children.push(element);
      stack.push(element);
    } else if (type === RES_XML_END_ELEMENT) {
      if (stack.length > 1) stack.pop();
    }
    at += size;
  }
  const manifest = root.children[0];
  if (!manifest) throw new ToolError('AndroidManifest.xml has no elements');
  return manifest;
}

const ANDROID_VERSIONS: Record<number, string> = {
  16: '4.1', 17: '4.2', 18: '4.3', 19: '4.4', 21: '5.0', 22: '5.1', 23: '6', 24: '7.0', 25: '7.1', 26: '8.0', 27: '8.1', 28: '9', 29: '10', 30: '11', 31: '12', 32: '12L', 33: '13', 34: '14', 35: '15', 36: '16',
};
const sdk = (value: string | undefined) => (value === undefined ? undefined : `${value}${ANDROID_VERSIONS[Number(value)] ? ` (Android ${ANDROID_VERSIONS[Number(value)]})` : ''}`);

// Permissions Google Play treats as dangerous or sensitive.
const SENSITIVE = /\.(READ_CONTACTS|WRITE_CONTACTS|READ_SMS|SEND_SMS|RECEIVE_SMS|READ_CALL_LOG|WRITE_CALL_LOG|CALL_PHONE|READ_PHONE_STATE|READ_PHONE_NUMBERS|RECORD_AUDIO|CAMERA|ACCESS_FINE_LOCATION|ACCESS_COARSE_LOCATION|ACCESS_BACKGROUND_LOCATION|READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE|MANAGE_EXTERNAL_STORAGE|READ_MEDIA_IMAGES|READ_MEDIA_VIDEO|READ_MEDIA_AUDIO|BODY_SENSORS|ACTIVITY_RECOGNITION|SYSTEM_ALERT_WINDOW|REQUEST_INSTALL_PACKAGES|BIND_ACCESSIBILITY_SERVICE|BIND_DEVICE_ADMIN|QUERY_ALL_PACKAGES|READ_CALENDAR|WRITE_CALENDAR|POST_NOTIFICATIONS|USE_BIOMETRIC|BLUETOOTH_SCAN|NEARBY_WIFI_DEVICES)$/;

function hasSigningBlock(bytes: Uint8Array): boolean {
  // "APK Sig Block 42" sits just before the central directory in v2+ signed APKs.
  const magic = new TextEncoder().encode('APK Sig Block 42');
  const from = Math.max(0, bytes.length - 64 * 1024 * 1024);
  outer: for (let i = bytes.length - magic.length; i >= from; i--) {
    for (let j = 0; j < magic.length; j++) if (bytes[i + j] !== magic[j]) continue outer;
    return true;
  }
  return false;
}

interface Report { lines: string[]; data: Record<string, unknown> }

function inspectApk(file: FileData, entries: ZipEntry[], byPath: Map<string, ZipEntry>): Report {
  const manifestEntry = byPath.get('AndroidManifest.xml') ?? byPath.get('base/manifest/AndroidManifest.xml');
  if (!manifestEntry) throw new ToolError('No AndroidManifest.xml in this archive');
  const raw = readZipEntry(file.bytes, manifestEntry);
  if (raw[0] === 0x0a || raw[0] === 0x12) throw new ToolError('This is an Android App Bundle (.aab), whose manifest is stored as protobuf; build an APK from it to inspect it here');
  const m = parseAxml(raw);
  const a = m.attrs;
  const usesSdk = m.children.find((c) => c.name === 'uses-sdk')?.attrs ?? {};
  const app = m.children.find((c) => c.name === 'application');
  const permissions = m.children.filter((c) => c.name === 'uses-permission' || c.name === 'uses-permission-sdk-23').map((c) => c.attrs.name ?? '?');
  const features = m.children.filter((c) => c.name === 'uses-feature' && c.attrs.name).map((c) => `${c.attrs.name}${c.attrs.required === 'false' ? ' (optional)' : ''}`);
  const components = (kind: string) => (app?.children ?? []).filter((c) => c.name === kind);
  const activities = [...components('activity'), ...components('activity-alias')];
  const launcher = activities.find((act) => act.children.some((f) => f.name === 'intent-filter' && f.children.some((c) => c.name === 'category' && c.attrs.name === 'android.intent.category.LAUNCHER')));
  const exported = [...activities, ...components('service'), ...components('receiver'), ...components('provider')].filter((c) => c.attrs.exported === 'true').map((c) => c.attrs.name ?? '?');
  const abis = [...new Set(entries.filter((e) => /^lib\/[^/]+\/[^/]+\.so$/.test(e.path)).map((e) => e.path.split('/')[1]!))];
  const dex = entries.filter((e) => /^classes\d*\.dex$/.test(e.path)).length;
  const v1 = entries.filter((e) => /^META-INF\/[^/]+\.(RSA|DSA|EC)$/i.test(e.path)).map((e) => e.path);
  const v2 = hasSigningBlock(file.bytes);
  const sensitive = permissions.filter((p) => SENSITIVE.test(p));
  const lines = [
    `Android app: ${a.package ?? '?'}`,
    `version: ${a.versionName ?? '?'} (code ${a.versionCode ?? '?'})`,
    `min SDK: ${sdk(usesSdk.minSdkVersion) ?? 'not set'}; target SDK: ${sdk(usesSdk.targetSdkVersion) ?? 'not set'}`,
    `components: ${activities.length} ${activities.length === 1 ? 'activity' : 'activities'}, ${plural(components('service').length, 'service')}, ${plural(components('receiver').length, 'receiver')}, ${plural(components('provider').length, 'provider')}`,
  ];
  if (launcher) lines.push(`launcher activity: ${launcher.attrs.name}`);
  lines.push(`code: ${dex} dex file${dex === 1 ? '' : 's'}${abis.length ? `; native libraries for ${abis.join(', ')}` : '; no native libraries'}`);
  lines.push(`signing: ${v2 ? 'v2+ signature block' : 'no v2+ block'}${v1.length ? `; v1 (JAR) signature ${v1.join(', ')}` : ''}${!v2 && !v1.length ? ' (unsigned)' : ''}`);
  if (app?.attrs.debuggable === 'true') lines.push('WARNING: android:debuggable is true');
  if (app?.attrs.usesCleartextTraffic === 'true') lines.push('note: allows unencrypted HTTP (usesCleartextTraffic)');
  if (app?.attrs.allowBackup !== 'false') lines.push('note: app data can be backed up (allowBackup is not false)');
  lines.push('', `permissions (${permissions.length}):`, ...permissions.map((p) => `  ${p}${SENSITIVE.test(p) ? '  [sensitive]' : ''}`));
  if (features.length) lines.push('', `features (${features.length}):`, ...features.map((f) => `  ${f}`));
  if (exported.length) lines.push('', `exported components (${exported.length}):`, ...exported.map((e) => `  ${e}`));
  return {
    lines,
    data: {
      kind: 'apk', package: a.package, versionName: a.versionName, versionCode: a.versionCode, minSdk: usesSdk.minSdkVersion, targetSdk: usesSdk.targetSdkVersion,
      permissions, sensitivePermissions: sensitive, features, launcher: launcher?.attrs.name, exported, abis, dexFiles: dex, signing: { v1, v2 },
      debuggable: app?.attrs.debuggable === 'true',
    },
  };
}

function inspectIpa(file: FileData, entries: ZipEntry[]): Report {
  const plistEntry = entries.find((e) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(e.path));
  if (!plistEntry) throw new ToolError('No Payload/*.app/Info.plist in this archive');
  const bytes = readZipEntry(file.bytes, plistEntry);
  const info = (new TextDecoder().decode(bytes.subarray(0, 6)) === 'bplist' ? parseBinaryPlist(bytes) : parsePlist(new TextDecoder().decode(bytes))) as Record<string, unknown>;
  const app = plistEntry.path.split('/')[1]!;
  const usage = Object.keys(info).filter((k) => /UsageDescription$/.test(k)).sort();
  const devices = (info.UIDeviceFamily as number[] | undefined)?.map((d) => ({ 1: 'iPhone', 2: 'iPad', 3: 'Apple TV', 4: 'Apple Watch', 6: 'Mac Catalyst', 7: 'Vision' } as Record<number, string>)[d] ?? String(d));
  const frameworks = entries.filter((e) => new RegExp(`^Payload/${app.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/Frameworks/[^/]+\\.framework/$`).test(e.path) || /\/Frameworks\/[^/]+\.framework\/Info\.plist$/.test(e.path)).map((e) => e.path.split('/Frameworks/')[1]!.split('/')[0]!);
  const signed = entries.some((e) => e.path === `Payload/${app}/_CodeSignature/CodeResources`);
  const provision = entries.some((e) => e.path === `Payload/${app}/embedded.mobileprovision`);
  const lines = [
    `iOS app: ${info.CFBundleDisplayName ?? info.CFBundleName ?? app} (${info.CFBundleIdentifier ?? '?'})`,
    `version: ${info.CFBundleShortVersionString ?? '?'} (build ${info.CFBundleVersion ?? '?'})`,
    `minimum iOS: ${info.MinimumOSVersion ?? '?'}${devices ? `; devices: ${devices.join(', ')}` : ''}`,
    `executable: ${info.CFBundleExecutable ?? '?'}; ${[...new Set(frameworks)].length} embedded frameworks`,
    `signing: ${signed ? 'code signature present' : 'no code signature'}${provision ? ', with a provisioning profile' : ''}`,
    '', `privacy permissions it asks for (${usage.length}):`, ...usage.map((k) => `  ${k}: ${String(info[k])}`),
  ];
  return { lines, data: { kind: 'ipa', bundleId: info.CFBundleIdentifier, name: info.CFBundleDisplayName ?? info.CFBundleName, version: info.CFBundleShortVersionString, build: info.CFBundleVersion, minimumOS: info.MinimumOSVersion, devices, permissions: Object.fromEntries(usage.map((k) => [k, info[k]])), frameworks: [...new Set(frameworks)], signed } };
}

const JAVA_VERSIONS: Record<number, string> = { 45: '1.1', 46: '1.2', 47: '1.3', 48: '1.4', 49: '5', 50: '6', 51: '7', 52: '8' };
const javaVersion = (major: number) => JAVA_VERSIONS[major] ?? String(major - 44);

function inspectJar(file: FileData, entries: ZipEntry[], byPath: Map<string, ZipEntry>): Report {
  const manifestEntry = byPath.get('META-INF/MANIFEST.MF');
  const attrs: Record<string, string> = {};
  if (manifestEntry) {
    const text = new TextDecoder().decode(readZipEntry(file.bytes, manifestEntry)).replace(/\r?\n /g, '');
    for (const line of text.split(/\r?\n\r?\n/)[0]!.split(/\r?\n/)) {
      const colon = line.indexOf(':');
      if (colon > 0) attrs[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
    }
  }
  const classes = entries.filter((e) => e.path.endsWith('.class') && !e.path.startsWith('META-INF/versions/'));
  const majors = new Map<number, number>();
  for (const entry of classes.slice(0, 200)) {
    const bytes = readZipEntry(file.bytes, entry);
    if (bytes.length >= 8 && bytes[0] === 0xca && bytes[1] === 0xfe) {
      const major = (bytes[6]! << 8) | bytes[7]!;
      majors.set(major, (majors.get(major) ?? 0) + 1);
    }
  }
  const highest = Math.max(0, ...majors.keys());
  const packages = new Set(classes.map((e) => e.path.slice(0, e.path.lastIndexOf('/')).replaceAll('/', '.')).filter(Boolean));
  const signed = entries.some((e) => /^META-INF\/[^/]+\.(RSA|DSA|EC)$/i.test(e.path));
  const nested = entries.filter((e) => /\.jar$/i.test(e.path)).length;
  const lines = [
    `Java archive: ${classes.length} classes in ${packages.size} packages${nested ? `, ${nested} nested JARs` : ''}`,
    highest ? `needs Java ${javaVersion(highest)} or later (class file version ${highest})` : 'no class files to date it',
    attrs['Main-Class'] ? `Main-Class: ${attrs['Main-Class']} (runs with java -jar)` : 'no Main-Class: not directly runnable',
    `signed: ${signed ? 'yes' : 'no'}`,
  ];
  const shown = ['Implementation-Title', 'Implementation-Version', 'Implementation-Vendor', 'Bundle-SymbolicName', 'Bundle-Version', 'Automatic-Module-Name', 'Created-By', 'Build-Jdk-Spec', 'Multi-Release', 'Start-Class', 'Spring-Boot-Version'];
  const present = shown.filter((k) => attrs[k]);
  if (present.length) lines.push('', 'manifest:', ...present.map((k) => `  ${k}: ${attrs[k]}`));
  return { lines, data: { kind: 'jar', classes: classes.length, packages: packages.size, javaVersion: highest ? javaVersion(highest) : null, classVersion: highest || null, mainClass: attrs['Main-Class'] ?? null, manifest: attrs, signed } };
}

export const appInspect: Engine = {
  id: 'app-inspect',
  params: {
    input: { type: 'file', description: 'An Android .apk, an iOS .ipa, or a Java .jar, .war or .aar.', required: true, accept: ['.apk', '.ipa', '.jar', '.war', '.aar', '.xapk', 'application/vnd.android.package-archive', 'application/java-archive'] },
  },
  run({ input }) {
    const file = input as FileData;
    const entries = readZipDirectory(file.bytes);
    const byPath = new Map(entries.map((e) => [e.path, e]));
    let report: Report;
    if (byPath.has('AndroidManifest.xml') || byPath.has('base/manifest/AndroidManifest.xml')) report = inspectApk(file, entries, byPath);
    else if (entries.some((e) => /^Payload\/[^/]+\.app\//.test(e.path))) report = inspectIpa(file, entries);
    else if (byPath.has('META-INF/MANIFEST.MF') || entries.some((e) => e.path.endsWith('.class'))) report = inspectJar(file, entries, byPath);
    else throw new ToolError('This ZIP is not an APK, IPA or JAR: it has no AndroidManifest.xml, Payload/*.app or Java classes');
    const files = entries.filter((e) => !e.directory);
    const total = files.reduce((s, e) => s + e.size, 0);
    return { text: [`${file.name}: ${plural(files.length, 'file')}, ${describeSize(file.bytes.length)}, ${describeSize(total)} unpacked`, ...report.lines].join('\n'), data: { ...report.data, files: files.length, size: file.bytes.length } };
  },
};
