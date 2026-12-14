import { inflateSync, unzlibSync } from 'fflate';
import { ToolError, type Engine } from '../../registry.ts';
import { setOwn } from '../data/json-tools.ts';
import { xml } from '../data/xml.ts';
import { parseXml, type XmlEl } from '../office/xml.ts';

// Decode SAML 2.0 messages: the HTTP-Redirect binding (raw DEFLATE, Base64, URL-encoded) and the
// HTTP-POST binding (Base64), then summarise the request or response. Signatures are not checked.

const local = (name: string) => name.slice(name.indexOf(':') + 1);
const isEl = (node: XmlEl | string): node is XmlEl => typeof node !== 'string';
const kids = (el: XmlEl | undefined, name?: string) => (el?.children ?? []).filter(isEl).filter((c) => name === undefined || local(c.name) === name);
const first = (el: XmlEl | undefined, name: string) => kids(el, name)[0];
function deep(el: XmlEl | undefined, name: string): XmlEl | undefined {
  for (const c of kids(el)) {
    if (local(c.name) === name) return c;
    const found = deep(c, name);
    if (found) return found;
  }
  return undefined;
}
const text = (el: XmlEl | undefined): string => (el ? el.children.map((c) => (isEl(c) ? text(c) : c)).join('').trim() : '');
const attr = (el: XmlEl | undefined, name: string) => el?.attrs[name];

function decodeBase64(value: string): Uint8Array {
  const cleaned = value.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) throw new ToolError('The SAML message is not Base64 (paste the SAMLRequest or SAMLResponse value, the whole URL, or the XML)');
  try {
    return Uint8Array.from(atob(cleaned), (c) => c.charCodeAt(0));
  } catch {
    throw new ToolError('The SAML message is not valid Base64');
  }
}

function toXml(input: string): { xml: string; binding: string; parameter?: string } {
  let value = input.trim();
  if (value.startsWith('<')) return { xml: value, binding: 'XML' };
  let parameter: string | undefined;
  // A whole URL or form body with SAMLRequest= or SAMLResponse=.
  const match = /(?:^|[?&])(SAMLRequest|SAMLResponse)=([^&#\s]+)/.exec(value);
  if (match) {
    parameter = match[1];
    try { value = decodeURIComponent(match[2]!); } catch { throw new ToolError('The SAML parameter has a malformed percent-escape'); }
  } else if (/%[0-9A-Fa-f]{2}/.test(value)) {
    try { value = decodeURIComponent(value); } catch { throw new ToolError('The SAML message has a malformed percent-escape'); }
  }
  const bytes = decodeBase64(value);
  const head = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart();
  if (head.startsWith('<')) return { xml: new TextDecoder().decode(bytes), binding: 'HTTP-POST (Base64)', parameter };
  // The binding uses raw DEFLATE; some libraries send it zlib-wrapped (a 2-byte header and a checksum).
  const inflated = (inflate: (data: Uint8Array) => Uint8Array) => {
    try {
      const text = new TextDecoder().decode(inflate(bytes));
      return text.trimStart().startsWith('<') ? text : undefined;
    } catch {
      return undefined;
    }
  };
  const raw = inflated(inflateSync);
  if (raw !== undefined) return { xml: raw, binding: 'HTTP-Redirect (DEFLATE + Base64)', parameter };
  const wrapped = inflated(unzlibSync);
  if (wrapped !== undefined) return { xml: wrapped, binding: 'HTTP-Redirect (zlib-wrapped DEFLATE + Base64)', parameter };
  throw new ToolError('The decoded bytes are neither XML nor DEFLATE-compressed XML; this is not a SAML message');
}

function summarise(root: XmlEl): Record<string, unknown> {
  const type = local(root.name);
  const out: Record<string, unknown> = { type };
  for (const name of ['ID', 'Version', 'IssueInstant', 'Destination', 'InResponseTo', 'AssertionConsumerServiceURL', 'ProtocolBinding', 'ForceAuthn', 'IsPassive']) {
    if (attr(root, name) !== undefined) out[name] = attr(root, name);
  }
  const issuer = first(root, 'Issuer');
  if (issuer) out.Issuer = text(issuer);
  const policy = first(root, 'NameIDPolicy');
  if (policy) out.NameIDPolicy = attr(policy, 'Format') ?? '';
  const status = first(root, 'Status');
  if (status) {
    const codes: string[] = [];
    for (let code = first(status, 'StatusCode'); code; code = first(code, 'StatusCode')) codes.push(attr(code, 'Value') ?? '');
    out.Status = codes.join(' / ');
    const message = first(status, 'StatusMessage');
    if (message) out.StatusMessage = text(message);
  }
  if (first(root, 'Signature')) out.signed = true;
  const nameId = first(root, 'NameID');
  if (nameId) out.NameID = text(nameId);
  if (first(root, 'EncryptedAssertion')) out.EncryptedAssertion = 'present (it needs the service provider\'s private key to read)';
  const assertion = first(root, 'Assertion') ?? (type === 'Assertion' ? root : undefined);
  if (assertion) {
    const a: Record<string, unknown> = { ID: attr(assertion, 'ID'), IssueInstant: attr(assertion, 'IssueInstant') };
    const aIssuer = first(assertion, 'Issuer');
    if (aIssuer) a.Issuer = text(aIssuer);
    a.signed = Boolean(first(assertion, 'Signature'));
    const subject = first(assertion, 'Subject');
    const id = first(subject, 'NameID');
    if (id) { a.NameID = text(id); if (attr(id, 'Format')) a.NameIDFormat = attr(id, 'Format'); }
    const data = deep(subject, 'SubjectConfirmationData');
    if (data) for (const name of ['Recipient', 'NotOnOrAfter', 'InResponseTo']) if (attr(data, name)) a[`SubjectConfirmation${name}`] = attr(data, name);
    const conditions = first(assertion, 'Conditions');
    if (conditions) {
      if (attr(conditions, 'NotBefore')) a.NotBefore = attr(conditions, 'NotBefore');
      if (attr(conditions, 'NotOnOrAfter')) a.NotOnOrAfter = attr(conditions, 'NotOnOrAfter');
      const audiences = kids(first(conditions, 'AudienceRestriction'), 'Audience').map(text);
      if (audiences.length) a.Audience = audiences;
    }
    const authn = first(assertion, 'AuthnStatement');
    if (authn) {
      if (attr(authn, 'AuthnInstant')) a.AuthnInstant = attr(authn, 'AuthnInstant');
      if (attr(authn, 'SessionIndex')) a.SessionIndex = attr(authn, 'SessionIndex');
      const ref = deep(authn, 'AuthnContextClassRef');
      if (ref) a.AuthnContextClassRef = text(ref);
    }
    const attributes: Record<string, string[]> = {};
    for (const statement of kids(assertion, 'AttributeStatement')) {
      for (const at of kids(statement, 'Attribute')) {
        const name = attr(at, 'FriendlyName') ? `${attr(at, 'Name')} (${attr(at, 'FriendlyName')})` : attr(at, 'Name') ?? '';
        setOwn(attributes, name, kids(at, 'AttributeValue').map(text));
      }
    }
    if (Object.keys(attributes).length) a.Attributes = attributes;
    out.Assertion = a;
  }
  return out;
}

function lines(summary: Record<string, unknown>, indent = ''): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(summary)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) out.push(`${indent}${key}: ${value.join(', ')}`);
    else if (value && typeof value === 'object') {
      out.push(`${indent}${key}:`);
      if (key === 'Attributes') for (const [name, values] of Object.entries(value)) out.push(`${indent}  ${name}: ${(values as string[]).join(', ')}`);
      else out.push(...lines(value as Record<string, unknown>, `${indent}  `));
    } else out.push(`${indent}${key}: ${value}`);
  }
  return out;
}

export const samlDecode: Engine = {
  id: 'saml-decode',
  params: {
    input: { type: 'text', description: 'A SAMLRequest or SAMLResponse value (from a redirect URL or a POSTed form), a whole URL containing one, or the XML itself.', required: true },
    output: { type: 'enum', values: ['summary', 'xml', 'both'], description: 'What to show: the key fields, the indented XML, or both.', default: 'both' },
  },
  run({ input, output }) {
    const decoded = toXml(String(input));
    let root: XmlEl;
    try {
      root = parseXml(decoded.xml);
    } catch (error) {
      throw new ToolError(`The decoded message is not well-formed XML: ${(error as Error).message}`);
    }
    const summary = { binding: decoded.binding, ...(decoded.parameter ? { parameter: decoded.parameter } : {}), ...summarise(root) };
    const pretty = (xml.run({ input: decoded.xml, mode: 'format', indent: 2 }, {}) as { text: string }).text;
    const parts = [
      ...(output !== 'xml' ? [lines(summary).join('\n'), 'Signatures are not verified: check them with your SAML library, against the identity provider\'s certificate.'] : []),
      ...(output !== 'summary' ? [pretty] : []),
    ];
    return { text: parts.join('\n\n'), data: { summary, xml: pretty, signaturesVerified: false } };
  },
};
