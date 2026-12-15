import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, StandardFonts, type PDFFont, type PDFObject } from 'pdf-lib';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import {
  OID, UnsupportedAlgorithm, buildCms, certificateMatchesKey, digest, digestName, importSigningKey, keyLabel, makeSelfSigned, SELF_SIGNED_KEY,
  publicJwkOfPrivate, readSignedData, readTimestamp, signedAttributesInput, signedBySelf, verifyWith, type SigningKey,
} from './cms.ts';
import { Asn1Error, commonName, concat, content, formatName, namesSelfIssued, octets, parseDer, raw, readCertificate, readTime, toHex, type Certificate } from './der.ts';
import { isUnsupported, spkiKeyProblem } from '../auth/key-problems.ts';
import { checkNumber, describeFile, embedImage, inputPdf, loadPdf, pageView, pdfFile, plural, round2, stem, walkDicts } from './util.ts';

// PDF digital signatures (PAdES-style): signing with a certificate the caller supplies or a
// self-signed one made on the device, and verifying the signatures a PDF holds. Signing appends
// an incremental update, so the original bytes and any earlier signatures stay as they were.
// Nothing here touches the network: no timestamp authority, no revocation data (LTV), no trust lists.

export const TRUST_NOTE = 'A "valid, trusted" mark in Adobe Acrobat or Reader needs a certificate from a provider on the Adobe Approved Trust List (AATL) or, for EU qualified signatures, the EU Trusted List; any other certificate shows the signer\'s identity as not verified until the reader trusts it by hand.';
export const SELF_SIGNED_NOTE = 'Self-signed: PDF readers will show the signer\'s identity as unknown or not verified. A self-signed certificate proves only that the file has not changed since it was signed; it is not a trusted or legal certification of who signed it.';
const OFFLINE_NOTE = 'No timestamp authority was contacted and no revocation data (LTV) was embedded, so the signing time is this device\'s clock as the signer claims it.';
const IDENTITY_NOT_CHECKED = 'not checked against trusted lists';

const SUB_FILTERS = ['ETSI.CAdES.detached', 'adbe.pkcs7.detached'] as const;
type SubFilter = (typeof SUB_FILTERS)[number];

const latin1 = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
};
const ascii = (text: string): Uint8Array => Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xff);
const isoSeconds = (date: Date): string => `${date.toISOString().slice(0, 19)}Z`;
const day = (date: Date): string => date.toISOString().slice(0, 10);

/** A PDF date string, UTC: D:YYYYMMDDHHmmSS+00'00'. */
const pdfDate = (date: Date): string => `D:${date.toISOString().slice(0, 19).replace(/[-:T]/g, '')}+00'00'`;

/** A text string for a PDF dictionary: PDFDocEncoding-safe ASCII as a literal, anything else as UTF-16BE hex. */
const pdfText = (text: string): string => (/^[\x20-\x7e]*$/.test(text) ? PDFString.of(text.replace(/[\\()]/g, '\\$&')).toString() : PDFHexString.fromText(text).toString());

function objectBytes(object: PDFObject): Uint8Array {
  const bytes = new Uint8Array(object.sizeInBytes());
  object.copyBytesInto(bytes, 0);
  return bytes;
}

// ---------------------------------------------------------------------------
// The certificate and key

interface Signer {
  key: SigningKey;
  certificate: Certificate;
  chain: Certificate[];
  selfSigned: boolean;
}

type Forge = typeof import('node-forge');

/**
 * node-forge is loaded only when a certificate file is read, so it never weighs on anything else; and only its
 * PKCS #12 parts (with the hashes a PKCS #12 MAC or key derivation may name), which register themselves on the
 * shared forge object. TLS, SSH and the rest of the library are left out.
 */
async function loadForge(): Promise<Forge> {
  await Promise.all([import('node-forge/lib/pkcs12.js'), import('node-forge/lib/sha512.js'), import('node-forge/lib/md5.js')]);
  const module = (await import('node-forge/lib/forge.js')) as unknown as { default?: Forge } & Forge;
  return module.default ?? module;
}

async function readPkcs12(file: FileData, password: string): Promise<Signer> {
  const forge = await loadForge();
  let p12: ReturnType<Forge['pkcs12']['pkcs12FromAsn1']>;
  try {
    const asn = forge.asn1.fromDer(forge.util.binary.raw.encode(file.bytes));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn, false, password);
  } catch (error) {
    const message = String((error as Error)?.message ?? error);
    if (/MAC could not be verified|Invalid password|wrong password|decrypt/i.test(message)) throw new ToolError(`The password for ${file.name} is wrong (the certificate file could not be decrypted with it)`);
    if (/unsupported|Unsupported/.test(message)) throw new ToolError(`${file.name} uses something this tool cannot read: ${message}`);
    throw new ToolError(`${file.name} is not a PKCS #12 (.p12 or .pfx) certificate file, or it is damaged`);
  }
  const keys: Uint8Array[] = [];
  const certs: Certificate[] = [];
  const toBytes = (binary: string) => ascii(binary);
  for (const safe of p12.safeContents) {
    for (const bag of safe.safeBags) {
      const anyBag = bag as typeof bag & { asn1?: ReturnType<Forge['asn1']['fromDer']> };
      if (bag.type === forge.pki.oids.keyBag || bag.type === forge.pki.oids.pkcs8ShroudedKeyBag) {
        if (bag.key) keys.push(toBytes(forge.asn1.toDer(forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(bag.key))).getBytes()));
        else if (anyBag.asn1) keys.push(toBytes(forge.asn1.toDer(anyBag.asn1).getBytes()));
      } else if (bag.type === forge.pki.oids.certBag) {
        const der = bag.cert ? forge.asn1.toDer(forge.pki.certificateToAsn1(bag.cert)).getBytes() : anyBag.asn1 ? forge.asn1.toDer(anyBag.asn1).getBytes() : undefined;
        if (der) {
          try { certs.push(readCertificate(toBytes(der))); } catch { /* skip a certificate that cannot be read */ }
        }
      }
    }
  }
  if (keys.length === 0) throw new ToolError(`${file.name} holds no private key; export the certificate together with its private key (a .p12 or .pfx with the key included)`);
  if (certs.length === 0) throw new ToolError(`${file.name} holds no certificate`);
  for (const pkcs8 of keys) {
    let key: SigningKey;
    try {
      key = await importSigningKey(pkcs8);
    } catch (error) {
      if (error instanceof UnsupportedAlgorithm) throw new ToolError(`${file.name}: ${error.message}`);
      throw new ToolError(`${file.name}: the private key could not be read`);
    }
    const jwk = await publicJwkOfPrivate(pkcs8);
    let certificate: Certificate | undefined;
    if (jwk) for (const cert of certs) if (!certificate && await certificateMatchesKey(cert, jwk)) certificate = cert;
    if (!certificate) continue;
    // The rest of the chain, signer first, then each issuer in turn.
    const chain = [certificate];
    for (let current = certificate; ;) {
      const issuer = certs.find((cert) => !chain.includes(cert) && formatName(cert.subject) === formatName(current.issuer));
      if (!issuer) break;
      chain.push(issuer);
      current = issuer;
    }
    return { key, certificate, chain, selfSigned: namesSelfIssued(certificate) && await signedBySelf(certificate) };
  }
  throw new ToolError(`${file.name}: none of its certificates matches its private key`);
}

// ---------------------------------------------------------------------------
// Writing the incremental update

interface XrefInfo { offset: number; stream: boolean; size: number }

function findLastXref(bytes: Uint8Array): XrefInfo {
  const tail = latin1(bytes.subarray(Math.max(0, bytes.length - 2048)));
  const at = tail.lastIndexOf('startxref');
  const match = at >= 0 ? /^startxref\s+(\d+)/.exec(tail.slice(at)) : null;
  const damaged = () => new ToolError('The PDF\'s cross-reference data is damaged, so a signature cannot be appended to it; re-save it first (for example with pdf-repack) and sign the result');
  if (!match) throw damaged();
  const offset = Number(match[1]);
  if (offset <= 0 || offset >= bytes.length) throw damaged();
  const after = latin1(bytes.subarray(offset, Math.min(bytes.length, offset + 64)));
  const stream = /^\s*\d+\s+\d+\s+obj\b/.test(after);
  if (!stream && !/^\s*xref\b/.test(after)) throw damaged();
  // The trailer's /Size: in the trailer after a classic table, or in the cross-reference stream's dictionary.
  const rest = latin1(bytes.subarray(offset, Math.min(bytes.length, offset + (stream ? 4096 : bytes.length))));
  const from = stream ? 0 : rest.indexOf('trailer');
  const size = /\/Size\s+(\d+)/.exec(rest.slice(Math.max(0, from)));
  return { offset, stream, size: size ? Number(size[1]) : 0 };
}

interface Written { number: number; generation: number; offset: number }

function xrefTable(entries: Written[]): string {
  const sorted = [...entries].sort((a, b) => a.number - b.number);
  let out = 'xref\n';
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1]!.number === sorted[j]!.number + 1) j++;
    out += `${sorted[i]!.number} ${j - i + 1}\n`;
    for (let k = i; k <= j; k++) out += `${String(sorted[k]!.offset).padStart(10, '0')} ${String(sorted[k]!.generation).padStart(5, '0')} n\r\n`;
    i = j + 1;
  }
  return out;
}

function xrefStream(entries: Written[], number: number, offset: number, trailer: string): Uint8Array {
  const sorted = [...entries, { number, generation: 0, offset }].sort((a, b) => a.number - b.number);
  const index: number[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1]!.number === sorted[j]!.number + 1) j++;
    index.push(sorted[i]!.number, j - i + 1);
    i = j + 1;
  }
  const data = new Uint8Array(sorted.length * 7);
  sorted.forEach((entry, i) => {
    const at = i * 7;
    data[at] = 1;
    data[at + 1] = (entry.offset >>> 24) & 0xff; data[at + 2] = (entry.offset >>> 16) & 0xff;
    data[at + 3] = (entry.offset >>> 8) & 0xff; data[at + 4] = entry.offset & 0xff;
    data[at + 5] = (entry.generation >>> 8) & 0xff; data[at + 6] = entry.generation & 0xff;
  });
  const head = `${number} 0 obj\n<< /Type /XRef /W [1 4 2] /Index [${index.join(' ')}] ${trailer} /Length ${data.length} >>\nstream\n`;
  return concat(ascii(head), data, ascii('\nendstream\nendobj\n'));
}

interface Appearance {
  pageIndex: number;
  font?: PDFFont;
  /** In displayed-page points, from the bottom left. */
  box?: { x: number; y: number; width: number; height: number };
  lines: string[];
  image?: FileData;
}

/** Add the signature field, its widget and appearance to `doc`; returns what changed and what is new. */
async function addField(doc: PDFDocument, sigRef: PDFRef, look: Appearance, platform: Parameters<Engine['run']>[1]) {
  const context = doc.context;
  const modified = new Set<PDFRef>();
  const rootRef = context.trailerInfo.Root as PDFRef;
  const catalog = doc.catalog;
  const page = doc.getPage(look.pageIndex);

  // The form: catalog /AcroForm, its /Fields, /SigFlags 3 (signatures exist, append only).
  let form: PDFDict;
  const formEntry = catalog.get(PDFName.of('AcroForm'));
  if (formEntry instanceof PDFRef) { form = context.lookup(formEntry, PDFDict); modified.add(formEntry); }
  else if (formEntry instanceof PDFDict) { form = formEntry; modified.add(rootRef); }
  else { form = context.obj({}); catalog.set(PDFName.of('AcroForm'), form); modified.add(rootRef); }
  let fields: PDFArray;
  const fieldsEntry = form.get(PDFName.of('Fields'));
  if (fieldsEntry instanceof PDFRef) { fields = context.lookup(fieldsEntry, PDFArray); modified.add(fieldsEntry); }
  else if (fieldsEntry instanceof PDFArray) fields = fieldsEntry;
  else { fields = context.obj([]); form.set(PDFName.of('Fields'), fields); }
  form.set(PDFName.of('SigFlags'), PDFNumber.of(3));

  const taken = new Set<string>();
  for (let i = 0; i < fields.size(); i++) {
    const field = context.lookup(fields.get(i));
    const title = field instanceof PDFDict ? field.get(PDFName.of('T')) : undefined;
    if (title instanceof PDFString || title instanceof PDFHexString) taken.add(title.decodeText());
  }
  let n = 1;
  while (taken.has(`Signature${n}`)) n++;
  const fieldName = `Signature${n}`;

  // The appearance: empty for an invisible signature, a bordered box of text (and a picture) otherwise.
  const view = pageView(page);
  let rect = [0, 0, 0, 0];
  let stream;
  if (look.box) {
    const { x, y, width, height } = look.box;
    const a = view.toPage(x, y);
    const b = view.toPage(x + width, y + height);
    rect = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)].map(round2);
    const font = look.font ?? doc.embedStandardFont(StandardFonts.Helvetica);
    const ops: string[] = ['q', '0.25 0.25 0.25 RG 0.75 w', `0.375 0.375 ${round2(width - 0.75)} ${round2(height - 0.75)} re S`];
    const pad = Math.min(6, width / 10, height / 10);
    let textLeft = pad;
    const resources: { Font: { Helv: PDFRef }; XObject?: { Img: PDFRef } } = { Font: { Helv: font.ref } };
    if (look.image) {
      const image = await embedImage(doc, look.image, platform);
      const scale = Math.min((width / 2 - pad * 1.5) / image.width, (height - 2 * pad) / image.height);
      const w = image.width * scale;
      const h = image.height * scale;
      ops.push('q', `${round2(w)} 0 0 ${round2(h)} ${round2(pad)} ${round2((height - h) / 2)} cm`, '/Img Do', 'Q');
      textLeft = pad * 2 + w;
      resources.XObject = { Img: image.ref };
      await image.embed();
    }
    const lines = look.lines.filter(Boolean);
    const room = width - textLeft - pad;
    let size = Math.min(10, (height - 2 * pad) / (lines.length * 1.25));
    for (const line of lines) {
      const at1 = font.widthOfTextAtSize(line, 1);
      if (at1 > 0) size = Math.min(size, room / at1);
    }
    size = Math.max(size, 1);
    const lead = size * 1.25;
    const top = (height + lines.length * lead) / 2 - size;
    ops.push('BT', '0 0 0 rg', `/Helv ${round2(size)} Tf`, `${round2(lead)} TL`, `${round2(textLeft)} ${round2(top)} Td`);
    lines.forEach((line, i) => ops.push(`${i === 0 ? '' : 'T* '}${font.encodeText(line).toString()} Tj`));
    ops.push('ET', 'Q');
    await font.embed();
    const matrix = { 0: [1, 0, 0, 1, 0, 0], 90: [0, 1, -1, 0, 0, 0], 180: [-1, 0, 0, -1, 0, 0], 270: [0, -1, 1, 0, 0, 0] }[view.rotation];
    stream = context.stream(ops.join('\n'), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, round2(width), round2(height)], Matrix: matrix, Resources: resources });
  } else {
    stream = context.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 0, 0] });
  }
  const apRef = context.register(stream);
  const widgetRef = context.register(context.obj({
    Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of(fieldName), V: sigRef, P: page.ref,
    Rect: rect, F: 132, AP: { N: apRef },
  }));
  fields.push(widgetRef);

  const annots = page.node.get(PDFName.of('Annots'));
  if (annots instanceof PDFRef) { context.lookup(annots, PDFArray).push(widgetRef); modified.add(annots); }
  else if (annots instanceof PDFArray) { annots.push(widgetRef); modified.add(page.ref); }
  else { page.node.set(PDFName.of('Annots'), context.obj([widgetRef])); modified.add(page.ref); }
  return { modified, fieldName, rect };
}

/** A certification (DocMDP) signature with P 1 forbids any change, a further signature included. */
function forbidsChanges(doc: PDFDocument): boolean {
  const perms = doc.catalog.lookupMaybe(PDFName.of('Perms'), PDFDict);
  const mdp = perms?.lookupMaybe(PDFName.of('DocMDP'), PDFDict);
  const references = mdp?.lookupMaybe(PDFName.of('Reference'), PDFArray);
  for (let i = 0; i < (references?.size() ?? 0); i++) {
    const reference = references!.lookupMaybe(i, PDFDict);
    const params = reference?.lookupMaybe(PDFName.of('TransformParams'), PDFDict);
    const p = params?.lookupMaybe(PDFName.of('P'), PDFNumber);
    if (p?.asNumber() === 1) return true;
  }
  return false;
}

interface SignOptions {
  signer: Signer;
  subFilter: SubFilter;
  name: string;
  reason: string;
  location: string;
  contactInfo: string;
  look: Appearance;
  now: Date;
}

/** Make sure new objects get numbers above every number the file has used, and return the first. */
function reserveNumbers(doc: PDFDocument, xref: XrefInfo): number {
  doc.context.largestObjectNumber = Math.max(doc.context.largestObjectNumber, xref.size - 1);
  return doc.context.largestObjectNumber + 1;
}

async function signPdf(original: Uint8Array, doc: PDFDocument, xref: XrefInfo, firstNew: number, options: SignOptions, platform: Parameters<Engine['run']>[1]) {
  const { signer, subFilter, now } = options;
  const context = doc.context;
  const sigRef = context.nextRef();
  const { modified, fieldName, rect } = await addField(doc, sigRef, options.look, platform);

  const objects: [PDFRef, PDFObject][] = [];
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (ref.objectNumber >= firstNew || modified.has(ref)) objects.push([ref, object]);
  }

  // The signature dictionary, written by hand so the placeholders sit at known offsets.
  const certBytes = signer.chain.reduce((sum, cert) => sum + cert.der.length, 0);
  let reserve = Math.ceil((certBytes + 2048) / 1024) * 1024;
  const byteRangeWidth = 40;
  const sigDict = (hexLength: number) => [
    '<<', '/Type /Sig', '/Filter /Adobe.PPKLite', `/SubFilter /${subFilter}`,
    `/ByteRange [${' '.repeat(byteRangeWidth)}]`,
    `/Contents <${'0'.repeat(hexLength)}>`,
    `/M ${pdfText(pdfDate(now))}`,
    `/Name ${pdfText(options.name)}`,
    ...(options.reason ? [`/Reason ${pdfText(options.reason)}`] : []),
    ...(options.location ? [`/Location ${pdfText(options.location)}`] : []),
    ...(options.contactInfo ? [`/ContactInfo ${pdfText(options.contactInfo)}`] : []),
    '/Prop_Build << /App << /Name /Gruntkit >> >>',
    '>>',
  ].join('\n');

  const trailerEntries = () => {
    const parts = [`/Root ${context.trailerInfo.Root!.toString()}`];
    if (context.trailerInfo.Info) parts.push(`/Info ${context.trailerInfo.Info.toString()}`);
    const id = context.trailerInfo.ID;
    parts.push(`/ID ${id ? id.toString() : (() => { const hex = toHex(crypto.getRandomValues(new Uint8Array(16))); return `[<${hex}> <${hex}>]`; })()}`);
    parts.push(`/Prev ${xref.offset}`);
    return parts.join(' ');
  };
  const idPart = trailerEntries();

  for (let attempt = 0; attempt < 3; attempt++) {
    const chunks: Uint8Array[] = [original];
    let position = original.length;
    const push = (bytes: Uint8Array) => { chunks.push(bytes); position += bytes.length; };
    const last = original[original.length - 1];
    if (last !== 0x0a && last !== 0x0d) push(ascii('\n'));
    const written: Written[] = [];
    const sigOffset = position;
    const sigText = `${sigRef.objectNumber} 0 obj\n${sigDict(reserve * 2)}\nendobj\n`;
    written.push({ number: sigRef.objectNumber, generation: 0, offset: position });
    push(ascii(sigText));
    for (const [ref, object] of objects) {
      written.push({ number: ref.objectNumber, generation: ref.generationNumber, offset: position });
      push(concat(ascii(`${ref.objectNumber} ${ref.generationNumber} obj\n`), objectBytes(object), ascii('\nendobj\n')));
    }
    const xrefOffset = position;
    if (xref.stream) {
      const number = context.largestObjectNumber + 1;
      push(xrefStream(written, number, xrefOffset, `/Size ${number + 1} ${idPart}`));
    } else {
      push(ascii(`${xrefTable(written)}trailer\n<< /Size ${context.largestObjectNumber + 1} ${idPart} >>\n`));
    }
    push(ascii(`startxref\n${xrefOffset}\n%%EOF\n`));
    const out = concat(...chunks);

    const contentsStart = sigOffset + sigText.indexOf('/Contents <') + '/Contents '.length;
    const contentsEnd = contentsStart + reserve * 2 + 2;
    const range = [0, contentsStart, contentsEnd, out.length - contentsEnd];
    const rangeText = range.join(' ').padEnd(byteRangeWidth, ' ');
    out.set(ascii(rangeText), sigOffset + sigText.indexOf('/ByteRange [') + '/ByteRange ['.length);

    const contentDigest = await digest(signer.key.hash, out.subarray(0, contentsStart), out.subarray(contentsEnd));
    const cms = await buildCms({
      key: signer.key, certificate: signer.certificate, chain: signer.chain, contentDigest,
      signingTime: subFilter === 'adbe.pkcs7.detached' ? now : undefined,
    });
    if (cms.length > reserve) { reserve = Math.ceil((cms.length + 1024) / 1024) * 1024; continue; }
    out.set(ascii(toHex(cms).toUpperCase()), contentsStart + 1);
    return { bytes: out, fieldName, rect, range, cmsBytes: cms.length };
  }
  throw new Error('the signature did not fit its reserved space');
}

// ---------------------------------------------------------------------------
// The sign engine

const certificateSummary = (cert: Certificate, selfSigned: boolean) => ({
  subject: formatName(cert.subject), issuer: formatName(cert.issuer), serialNumber: cert.serialHex,
  notBefore: isoSeconds(cert.notBefore), notAfter: isoSeconds(cert.notAfter), selfSigned, key: keyLabel(cert.spki),
});

/** Replace characters the standard font cannot draw, for text that comes from a certificate. */
function drawable(font: PDFFont, text: string): string {
  const set = new Set(font.getCharacterSet());
  return Array.from(text, (ch) => (set.has(ch.codePointAt(0)!) ? ch : '?')).join('');
}

/** How long a self-signed certificate made for one signature is valid. */
export const SELF_SIGNED_DAYS = 365;

export const pdfDigitalSign: Engine = {
  id: 'pdf-digital-sign',
  outputsFiles: true,
  /**
   * A page for signing with a self-signed certificate says what certificate run() makes. A run makes a new key
   * and reads the clock, so no run is behind the table: its rows are the constants run() makes the certificate with.
   */
  tables(fixed) {
    if (fixed.selfSigned !== true) return undefined;
    return [{
      runs: [],
      read: () => ({
        title: 'The certificate made for each signature',
        head: ['Part', 'In each self-signed certificate'],
        rows: [
          ['Key', `RSA ${SELF_SIGNED_KEY.bits}, new for each signature and discarded after it`],
          ['Signature', `${SELF_SIGNED_KEY.hash} with RSA`],
          ['Subject and issuer', 'CN= the name you give: the certificate signs itself'],
          ['Valid', `${SELF_SIGNED_DAYS} days, from ${SELF_SIGNED_KEY.minutesBefore} minutes before signing`],
          ['Signature format', SUB_FILTERS.join(' or ')],
          ['Readers show the signer as', 'unknown or not verified'],
        ],
        note: 'It proves the file has not changed since it was signed, not who signed it.',
      }),
    }];
  },
  params: {
    input: inputPdf,
    certificate: { type: 'file', accept: ['.p12', '.pfx', 'application/x-pkcs12'], secret: true, description: 'Your signing certificate with its private key, as a PKCS #12 file (.p12 or .pfx). It is read where the tool runs and never stored or sent anywhere. Leave it out and set "selfSigned" to sign without one.' },
    password: { type: 'string', default: '', secret: true, description: 'The password of the certificate file.' },
    selfSigned: { type: 'boolean', default: false, description: 'Sign without a certificate file: a new key pair and a self-signed certificate for "name" are made on this device for this one signature and then discarded. Readers will show the signer as unknown or not verified.' },
    name: { type: 'string', default: '', description: 'The signer\'s name for a self-signed certificate (required with "selfSigned"). With a certificate file, the name comes from the certificate.' },
    reason: { type: 'string', default: '', description: 'Optional reason for signing, such as "I approve this document".' },
    location: { type: 'string', default: '', description: 'Optional place of signing, such as "London".' },
    contactInfo: { type: 'string', default: '', description: 'Optional contact details for the signer, such as an email address.' },
    subFilter: { type: 'enum', values: SUB_FILTERS, default: 'ETSI.CAdES.detached', description: 'Signature format: "ETSI.CAdES.detached" (PAdES, the current standard) or "adbe.pkcs7.detached" (the older Adobe format, for old readers).' },
    visible: { type: 'boolean', default: false, description: 'Draw a signature box on the page. Off by default: the signature is invisible and shows in the reader\'s signature panel.' },
    page: { type: 'number', default: 0, description: 'Page for the visible box, 1-based; 0 means the last page.' },
    x: { type: 'number', default: 72, description: 'Distance of the box\'s left edge from the left of the displayed page, in points (1/72 inch).' },
    y: { type: 'number', default: 72, description: 'Distance of the box\'s bottom edge from the bottom of the displayed page, in points.' },
    width: { type: 'number', default: 200, description: 'Width of the box in points.' },
    height: { type: 'number', default: 60, description: 'Height of the box in points.' },
    text: { type: 'string', default: '', description: 'Text for the visible box, lines separated by "\\n" or new lines. Empty shows "Digitally signed by", the name, the date and the reason and location.' },
    image: { type: 'file', accept: ['image/*'], description: 'Optional picture of a handwritten signature, drawn at the left of the visible box.' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    const certFile = args.certificate as FileData | undefined;
    const selfSigned = args.selfSigned as boolean;
    const subFilter = args.subFilter as SubFilter;
    const name = (args.name as string).trim();
    if (certFile && selfSigned) throw new ToolError('Give either a "certificate" file or "selfSigned": true, not both');
    if (!certFile && !selfSigned) throw new ToolError('Give a "certificate" (.p12 or .pfx) with its "password", or set "selfSigned": true with a "name" to sign with a self-signed certificate made on this device');
    if (selfSigned && !name) throw new ToolError('"name" is required with "selfSigned": it is the signer\'s name in the self-signed certificate');
    if (selfSigned && name.length > 64) throw new ToolError('"name" is too long; a certificate common name has at most 64 characters');
    if ((args.password as string) && !certFile) throw new ToolError('"password" is for a certificate file; leave it out with "selfSigned"');

    const doc = await loadPdf(file);
    const count = doc.getPageCount();
    const xref = findLastXref(file.bytes);
    const firstNew = reserveNumbers(doc, xref);
    if (forbidsChanges(doc)) throw new ToolError(`${file.name} carries a certification signature that permits no changes, so another signature would break it`);
    const now = new Date();

    let signer: Signer;
    try {
      if (certFile) signer = await readPkcs12(certFile, args.password as string);
      else {
        const made = await makeSelfSigned(name, now, SELF_SIGNED_DAYS);
        signer = { key: made.key, certificate: made.certificate, chain: [made.certificate], selfSigned: true };
      }
    } catch (error) {
      if (error instanceof ToolError) throw error;
      if (error instanceof Asn1Error) throw new ToolError(`The certificate could not be read: ${error.message}`);
      throw error;
    }
    const cert = signer.certificate;
    const signerName = selfSigned ? name : commonName(cert.subject) ?? formatName(cert.subject);

    const visible = args.visible as boolean;
    const pageNumber = args.page as number;
    if (!Number.isInteger(pageNumber) || pageNumber < 0 || pageNumber > count) throw new ToolError(`"page" must be a whole number from 1 to ${count}, or 0 for the last page`);
    const pageIndex = visible ? (pageNumber === 0 ? count - 1 : pageNumber - 1) : 0;
    const look: Appearance = { pageIndex, lines: [] };
    if (visible) {
      const { x, y, width, height } = args as Record<string, number>;
      checkNumber(width!, 'width', 20, 14400);
      checkNumber(height!, 'height', 10, 14400);
      const view = pageView(doc.getPage(pageIndex));
      if (x! < 0 || y! < 0 || x! + width! > view.width + 1e-6 || y! + height! > view.height + 1e-6) {
        throw new ToolError(`The box (${width} x ${height} pt at x=${x}, y=${y}) does not fit on page ${pageIndex + 1}, which is ${round2(view.width)} x ${round2(view.height)} pt; change x, y, width or height`);
      }
      look.box = { x: x!, y: y!, width: width!, height: height! };
      const font = doc.embedStandardFont(StandardFonts.Helvetica);
      look.font = font;
      const custom = (args.text as string).replace(/\\n/g, '\n');
      if (custom.trim()) {
        const charset = new Set(font.getCharacterSet());
        for (const ch of custom.replace(/\r?\n/g, '')) {
          if (!charset.has(ch.codePointAt(0)!)) throw new ToolError(`"text" contains "${ch}", which the built-in PDF font cannot draw; only Latin text in the Windows-1252 (WinAnsi) set is supported`);
        }
        look.lines = custom.split(/\r?\n/);
      } else {
        look.lines = [
          'Digitally signed by', drawable(font, signerName), `Date: ${now.toISOString().slice(0, 19).replace('T', ' ')} UTC`,
          ...(args.reason ? [drawable(font, `Reason: ${args.reason as string}`)] : []),
          ...(args.location ? [drawable(font, `Location: ${args.location as string}`)] : []),
          ...(signer.selfSigned ? ['Self-signed certificate'] : []),
        ];
      }
      look.image = args.image as FileData | undefined;
    } else if (args.image) {
      throw new ToolError('"image" is drawn in the visible signature box; set "visible": true as well');
    }

    const earlier = findSignatures(doc).length;
    const result = await signPdf(file.bytes, doc, xref, firstNew, {
      signer, subFilter, now, look, name: signerName,
      reason: args.reason as string, location: args.location as string, contactInfo: args.contactInfo as string,
    }, platform);
    const out = pdfFile(`${stem(file.name)}-signed.pdf`, result.bytes);

    const notes: string[] = [];
    if (now < cert.notBefore || now > cert.notAfter) notes.push(`Warning: the certificate is not valid now (valid ${day(cert.notBefore)} to ${day(cert.notAfter)}), so readers will report the signature as not valid.`);
    const usage = cert.extensions.get(OID.keyUsage);
    if (usage) {
      const bits = content(parseDer(usage.value));
      if (bits.length > 1 && !(bits[1]! & 0xc0)) notes.push('Warning: the certificate\'s key usage does not include digital signatures or non-repudiation; readers may reject it for signing.');
    }
    const lines = [
      describeFile(out, count),
      `Signed ${signer.selfSigned ? `with a self-signed certificate for "${signerName}"` : `as "${signerName}"`} (${keyLabel(cert.spki)}, ${signer.key.hash}), ${subFilter}, ${visible ? `visible box on page ${pageIndex + 1}` : 'invisible signature'}, field "${result.fieldName}".`,
      `Certificate: ${formatName(cert.subject)}; issued by ${signer.selfSigned ? 'itself (self-signed)' : formatName(cert.issuer)}; valid ${isoSeconds(cert.notBefore)} to ${isoSeconds(cert.notAfter)}.`,
      `Signing time (claimed): ${isoSeconds(now)}.`,
      `The signature covers the whole file except its own value (byte range ${result.range.join(' ')}); it was appended as an incremental update, so the original bytes${earlier ? ` and the ${plural(earlier, 'earlier signature')}` : ''} are unchanged.`,
      ...notes,
      ...(signer.selfSigned ? [SELF_SIGNED_NOTE] : []),
      TRUST_NOTE,
      OFFLINE_NOTE,
      ...(selfSigned ? ['The key pair was made on this device for this signature and has been discarded; it was not saved or sent anywhere.'] : []),
    ];
    return {
      text: lines.join('\n'),
      data: {
        file: out.name, pages: count, bytes: out.bytes.length, field: result.fieldName, subFilter,
        signer: signerName, selfSigned: signer.selfSigned, certificate: certificateSummary(cert, signer.selfSigned),
        chainLength: signer.chain.length, digestAlgorithm: signer.key.hash, signingTime: isoSeconds(now), byteRange: result.range,
        visible: visible ? { page: pageIndex + 1, rect: result.rect } : false, earlierSignatures: earlier,
        identity: signer.selfSigned ? 'self-signed: readers show the signer as unknown or not verified' : 'as stated by the certificate; trust depends on the reader\'s trust lists',
        trusted: false, timestamp: false, ltv: false, notes,
      },
      files: [out],
    };
  },
};

// ---------------------------------------------------------------------------
// Verifying

interface FoundSignature { dict: PDFDict; field?: string }

function findSignatures(doc: PDFDocument): FoundSignature[] {
  const found: FoundSignature[] = [];
  const seen = new Set<PDFDict>();
  walkDicts(doc, (dict) => {
    if (seen.has(dict)) return;
    if (dict.get(PDFName.of('ByteRange')) instanceof PDFArray && dict.has(PDFName.of('Contents')) && !dict.has(PDFName.of('FT'))) {
      seen.add(dict);
      found.push({ dict });
    }
  });
  // Field names, from the form's field tree.
  const names = new Map<PDFDict, string>();
  const visit = (object: PDFObject | undefined, prefix: string, depth: number) => {
    const field = object instanceof PDFRef ? doc.context.lookup(object) : object;
    if (!(field instanceof PDFDict) || depth > 32) return;
    const title = field.get(PDFName.of('T'));
    const own = title instanceof PDFString || title instanceof PDFHexString ? title.decodeText() : '';
    const full = own ? (prefix ? `${prefix}.${own}` : own) : prefix;
    const value = field.get(PDFName.of('V'));
    const sig = value instanceof PDFRef ? doc.context.lookup(value) : value;
    if (sig instanceof PDFDict) names.set(sig, full);
    const kids = field.lookupMaybe(PDFName.of('Kids'), PDFArray);
    for (let i = 0; i < (kids?.size() ?? 0); i++) visit(kids!.get(i), full, depth + 1);
  };
  const form = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  const fields = form?.lookupMaybe(PDFName.of('Fields'), PDFArray);
  for (let i = 0; i < (fields?.size() ?? 0); i++) visit(fields!.get(i), '', 0);
  for (const entry of found) entry.field = names.get(entry.dict);
  return found;
}

const textOf = (dict: PDFDict, key: string): string | undefined => {
  const value = dict.get(PDFName.of(key));
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : undefined;
};
const nameOfKey = (dict: PDFDict, key: string): string | undefined => {
  const value = dict.get(PDFName.of(key));
  return value instanceof PDFName ? value.decodeText() : undefined;
};

/** A PDF date (D:YYYYMMDDHHmmSSOHH'mm') as ISO 8601, or undefined. */
function parsePdfDate(text: string | undefined): string | undefined {
  const match = text && /^(?:D:)?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(Z|[+-]\d\d'?\d\d'?|[+-]\d\d)?/.exec(text);
  if (!match) return undefined;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00', zone = 'Z'] = match;
  const offset = zone === 'Z' ? 0 : (zone.startsWith('-') ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.replace(/'/g, '').slice(3, 5) || 0));
  const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)) - offset * 60_000;
  return Number.isFinite(ms) ? isoSeconds(new Date(ms)) : undefined;
}

interface Report {
  index: number;
  field?: string;
  subFilter?: string;
  type: 'signature' | 'document timestamp';
  signer?: string;
  subject?: string;
  issuer?: string;
  serialNumber?: string;
  key?: string;
  selfSigned?: boolean;
  notBefore?: string;
  notAfter?: string;
  validAtSigningTime?: boolean;
  signingTime?: string;
  signingTimeSource?: string;
  timestampToken?: { time: string; authority?: string; matchesSignature: boolean };
  reason?: string;
  location?: string;
  contactInfo?: string;
  byteRange?: number[];
  coversWholeFile: boolean;
  bytesAfterSignature: number;
  digestAlgorithm?: string;
  digestMatches?: boolean;
  signatureValid?: boolean;
  /** "changed-after-signing": what was signed is unchanged, but the file has bytes the signature does not cover (an incremental update, or a later signature). */
  integrity: 'intact' | 'changed-after-signing' | 'changed' | 'unknown';
  identity: string;
  problems: string[];
}

/**
 * Why Web Crypto would not check a signature, in fixed words. Its own message differs in every engine (Chrome's
 * is often empty) and names no cause, so the signer's key is read for one (see auth/key-problems.ts).
 */
export function uncheckable(error: unknown, spki: Uint8Array | undefined): string {
  if (isUnsupported(error)) return 'the signature could not be checked here: Web Crypto in this browser or runtime does not support the signer\'s key or signature algorithm';
  let why: string | undefined;
  try { why = spki && spkiKeyProblem(spki); } catch { /* the fixed sentence */ }
  return why
    ? `the signature could not be checked, because the key in the signer's certificate cannot be used: ${why}`
    : 'the signature could not be checked: Web Crypto here refused the signer\'s key or the signature value, and nothing wrong was found in the way the key is written';
}

async function checkSignature(bytes: Uint8Array, found: FoundSignature, index: number): Promise<Report> {
  const { dict } = found;
  const subFilter = nameOfKey(dict, 'SubFilter');
  const isTimestamp = subFilter === 'ETSI.RFC3161' || nameOfKey(dict, 'Type') === 'DocTimeStamp';
  const report: Report = {
    index, field: found.field, subFilter, type: isTimestamp ? 'document timestamp' : 'signature',
    reason: textOf(dict, 'Reason'), location: textOf(dict, 'Location'), contactInfo: textOf(dict, 'ContactInfo'),
    coversWholeFile: false, bytesAfterSignature: 0, integrity: 'unknown', identity: IDENTITY_NOT_CHECKED, problems: [],
  };
  const claimed = parsePdfDate(textOf(dict, 'M'));

  // The byte ranges: [0 a b c], the gap a..b holding exactly the hex /Contents string.
  const rangeArray = dict.get(PDFName.of('ByteRange')) as PDFArray;
  const range: number[] = [];
  for (let i = 0; i < rangeArray.size(); i++) {
    const value = rangeArray.get(i);
    range.push(value instanceof PDFNumber ? value.asNumber() : NaN);
  }
  report.byteRange = range;
  const [a, b, c, d] = range;
  const wellFormed = range.length === 4 && range.every((n) => Number.isInteger(n) && n >= 0) && a === 0 && b! < c! && c! + d! <= bytes.length;
  if (!wellFormed) {
    report.problems.push(`the byte range [${range.join(' ')}] is not of the form [0 a b c] within the file, so what was signed cannot be determined`);
    report.integrity = 'changed';
    return report;
  }
  report.coversWholeFile = c! + d! === bytes.length;
  report.bytesAfterSignature = bytes.length - (c! + d!);
  const gap = latin1(bytes.subarray(b!, c!));
  const hex = /^<([0-9A-Fa-f\s]*)>$/.exec(gap);
  if (!hex) {
    report.problems.push('the unsigned gap in the byte range is not exactly the signature value, so the signed ranges may hide content');
    report.integrity = 'changed';
    return report;
  }
  const digits = hex[1]!.replace(/\s/g, '');
  const cmsBytes = Uint8Array.from({ length: Math.floor(digits.length / 2) }, (_, i) => Number.parseInt(digits.slice(i * 2, i * 2 + 2), 16));

  if (subFilter === 'adbe.x509.rsa_sha1') {
    report.problems.push('adbe.x509.rsa_sha1 signatures (a raw PKCS #1 value with the certificate in /Cert) are not checked by this tool');
    report.signingTime = claimed;
    report.signingTimeSource = 'the signature dictionary (/M)';
    return report;
  }

  let signed;
  try {
    signed = readSignedData(cmsBytes);
  } catch (error) {
    report.problems.push(`the signature value is not readable CMS SignedData (${(error as Error).message})`);
    return report;
  }
  const info = signed.signer;
  const cert = info.signer;
  if (signed.signerCount > 1) report.problems.push(`the signature holds ${signed.signerCount} signers; only the first is checked`);
  if (cert) {
    report.signer = commonName(cert.subject) ?? formatName(cert.subject);
    report.subject = formatName(cert.subject);
    report.issuer = formatName(cert.issuer);
    report.serialNumber = cert.serialHex;
    report.key = keyLabel(cert.spki);
    report.notBefore = isoSeconds(cert.notBefore);
    report.notAfter = isoSeconds(cert.notAfter);
    report.selfSigned = namesSelfIssued(cert) && await signedBySelf(cert);
  } else {
    report.signer = textOf(dict, 'Name');
    report.problems.push('the signer\'s certificate is not included in the signature, so the signature cannot be checked');
  }
  report.digestAlgorithm = info.digestHash ?? info.digestOid;

  // The signing time: a timestamp token's time, else the signing-time attribute, else /M.
  const timeAttr = info.attributes.get(OID.signingTime)?.[0];
  let signingTime: Date | undefined;
  if (timeAttr) {
    try { signingTime = readTime(timeAttr); report.signingTime = isoSeconds(signingTime); report.signingTimeSource = 'the signing-time attribute (signer\'s clock)'; } catch { /* fall back to /M */ }
  }
  if (!report.signingTime && claimed) { report.signingTime = claimed; report.signingTimeSource = 'the signature dictionary /M (signer\'s clock)'; signingTime = new Date(claimed); }
  const tokenAttr = info.unsignedAttributes.get(OID.timestampToken)?.[0];
  if (tokenAttr) {
    try {
      const token = readTimestamp(raw(tokenAttr));
      const matches = !!token.imprintHash && sameDigest(await digest(token.imprintHash, info.signature), token.imprint);
      report.timestampToken = { time: isoSeconds(token.time), authority: token.authority ? formatName(token.authority.subject) : undefined, matchesSignature: matches };
    } catch {
      report.problems.push('the embedded timestamp token could not be read');
    }
  }

  if (!info.digestHash) {
    report.problems.push(`unsupported digest algorithm ${info.digestOid}`);
    return report;
  }
  const signedContent = concat(bytes.subarray(0, b!), bytes.subarray(c!, c! + d!));
  try {
    if (isTimestamp) {
      const token = readTimestamp(cmsBytes);
      report.signingTime = isoSeconds(token.time);
      report.signingTimeSource = 'the timestamp itself (time-stamping authority)';
      signingTime = token.time;
      report.digestMatches = !!token.imprintHash && sameDigest(await digest(token.imprintHash, signedContent), token.imprint);
      const eDigest = info.attributes.get(OID.messageDigest)?.[0];
      const eContentOk = !!eDigest && !!signed.eContent && sameDigest(await digest(info.digestHash, signed.eContent), octets(eDigest));
      if (!eContentOk) report.digestMatches = false;
    } else if (info.signedAttrs) {
      const messageDigest = info.attributes.get(OID.messageDigest)?.[0];
      if (!messageDigest) report.problems.push('the signed attributes have no message digest');
      else report.digestMatches = sameDigest(await digest(info.digestHash, signedContent), octets(messageDigest));
    } else if (signed.eContent) {
      report.problems.push('the signature encapsulates content instead of signing the byte ranges');
    } else {
      report.digestMatches = undefined;
    }
    if (cert) {
      const input = info.signedAttrs ? signedAttributesInput(info.signedAttrs) : signedContent;
      report.signatureValid = await verifyWith(cert.spki, info.signatureAlgorithm, info.digestHash, input, info.signature);
      if (!info.signedAttrs && report.signatureValid) report.digestMatches = true;
    }
  } catch (error) {
    if (error instanceof UnsupportedAlgorithm || error instanceof Asn1Error) report.problems.push(`the signature could not be checked: ${error.message}`);
    else if (error instanceof DOMException || error instanceof TypeError) report.problems.push(uncheckable(error, cert?.spki));
    else throw error;
  }
  if (cert && signingTime && !Number.isNaN(signingTime.getTime())) report.validAtSigningTime = signingTime >= cert.notBefore && signingTime <= cert.notAfter;
  if (report.digestMatches === false || report.signatureValid === false) report.integrity = 'changed';
  else if (report.digestMatches && report.signatureValid) report.integrity = report.coversWholeFile ? 'intact' : 'changed-after-signing';
  if (isTimestamp) report.identity = 'time-stamping authority not checked against trusted lists';
  return report;
}

const sameDigest = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

const yesNo = (value: boolean | undefined, yes: string, no: string, unknown = 'not checked'): string => (value === undefined ? unknown : value ? yes : no);

function describeReport(r: Report, laterSignatures: number): string[] {
  const lines = [`Signature ${r.index}${r.field ? ` (field "${r.field}")` : ''}: ${r.type}${r.subFilter ? `, ${r.subFilter}` : ''}`];
  if (r.signer) lines.push(`  Signer: ${r.signer}`);
  if (r.subject) lines.push(`  Certificate subject: ${r.subject}`);
  if (r.issuer) lines.push(`  Certificate issuer: ${r.issuer}${r.selfSigned ? ' (self-signed: the certificate vouches for itself)' : ''}`);
  if (r.key) lines.push(`  Key: ${r.key}${r.serialNumber ? `, serial ${r.serialNumber}` : ''}`);
  if (r.notBefore) lines.push(`  Certificate validity: ${r.notBefore} to ${r.notAfter}${r.validAtSigningTime === undefined ? '' : r.validAtSigningTime ? ' (valid at the claimed signing time)' : ' (NOT valid at the claimed signing time)'}`);
  if (r.signingTime) lines.push(`  Signing time claimed: ${r.signingTime}, from ${r.signingTimeSource}`);
  if (r.timestampToken) lines.push(`  Timestamp token: ${r.timestampToken.time}${r.timestampToken.authority ? ` from ${r.timestampToken.authority}` : ''}; ${r.timestampToken.matchesSignature ? 'it matches this signature' : 'it does NOT match this signature'} (the authority is not checked)`);
  for (const [label, value] of [['Reason', r.reason], ['Location', r.location], ['Contact', r.contactInfo]] as const) if (value) lines.push(`  ${label}: ${value}`);
  if (r.byteRange) {
    lines.push(r.coversWholeFile
      ? '  Byte ranges: cover the whole file (except the signature value itself)'
      : `  Byte ranges: do NOT cover the whole file: ${plural(r.bytesAfterSignature, 'byte')} were added after this signature${laterSignatures ? `, including ${plural(laterSignatures, 'later signature')}` : ''}, so the file was changed after signing`);
  }
  lines.push(`  Digest (${r.digestAlgorithm ?? 'unknown'}): ${yesNo(r.digestMatches, 'matches the signed content', 'does NOT match: the signed content was changed')}`);
  lines.push(`  Signature: ${yesNo(r.signatureValid, 'cryptographically valid for the certificate\'s public key', 'INVALID for the certificate\'s public key')}`);
  for (const problem of r.problems) lines.push(`  Problem: ${problem}`);
  const integrity = {
    intact: 'intact',
    'changed-after-signing': 'the signed part is intact, but the file was CHANGED after signing: not the whole document is signed',
    changed: 'CHANGED',
    unknown: 'could not be determined',
  }[r.integrity];
  lines.push(`  Integrity: ${integrity}`);
  lines.push(`  Identity: ${r.identity}`);
  return lines;
}

export const pdfVerifySignature: Engine = {
  id: 'pdf-verify-signature',
  params: { input: inputPdf },
  async run(args) {
    const file = args.input as FileData;
    let doc: PDFDocument;
    try {
      doc = await loadPdf(file);
    } catch (error) {
      // Signature values are not encrypted, so the signatures of a password-protected file can still be checked.
      if (!(error instanceof ToolError) || !/password-protected/.test(error.message)) throw error;
      doc = await PDFDocument.load(file.bytes, { updateMetadata: false, ignoreEncryption: true });
    }
    const found = findSignatures(doc);
    const reports: Report[] = [];
    const sorted = found
      .map((entry) => {
        const range = entry.dict.get(PDFName.of('ByteRange'));
        let end = 0;
        if (range instanceof PDFArray && range.size() === 4) {
          const c = range.get(2);
          const d = range.get(3);
          end = (c instanceof PDFNumber ? c.asNumber() : 0) + (d instanceof PDFNumber ? d.asNumber() : 0);
        }
        return { entry, end };
      })
      .sort((x, y) => x.end - y.end);
    for (const [i, { entry }] of sorted.entries()) reports.push(await checkSignature(file.bytes, entry, i + 1));
    const limits = 'Trust chains and revocation are not checked: that needs trust lists (such as the Adobe Approved Trust List or the EU Trusted List) and the network. So this reports integrity (intact or changed) and the identity the certificate states, not whether that identity is trusted.';
    if (reports.length === 0) {
      return {
        text: [`${file.name}: no digital signatures found.`, limits].join('\n'),
        data: { file: file.name, count: 0, signatures: [], trustChecked: false, revocationChecked: false },
      };
    }
    const tally = (integrity: Report['integrity']) => reports.filter((r) => r.integrity === integrity).length;
    const unknown = tally('unknown');
    const changedLater = tally('changed-after-signing');
    const lines = [`${file.name}: ${plural(reports.length, 'signature')}; ${tally('intact')} intact, ${tally('changed')} changed${changedLater ? `, ${changedLater} valid for what ${changedLater === 1 ? 'it signs' : 'they sign'} but the file was changed after signing` : ''}${unknown ? `, ${unknown} could not be checked` : ''}.`];
    reports.forEach((r, i) => {
      lines.push('');
      lines.push(...describeReport(r, reports.length - i - 1));
    });
    if (reports.some((r) => r.selfSigned)) lines.push('', SELF_SIGNED_NOTE);
    lines.push('', limits, TRUST_NOTE);
    return {
      text: lines.join('\n'),
      data: { file: file.name, count: reports.length, signatures: reports, trustChecked: false, revocationChecked: false },
    };
  },
};
