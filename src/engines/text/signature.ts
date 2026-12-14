import { ToolError, type Engine } from '../../registry.ts';

// An email signature as mail clients want it: tables for layout, every style inline, no
// classes, scripts or web fonts, so Gmail, Outlook and Apple Mail show the same thing.

const escape = (text: string) => text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

const FONTS: Record<string, string> = {
  arial: 'Arial,Helvetica,sans-serif',
  verdana: 'Verdana,Geneva,sans-serif',
  tahoma: 'Tahoma,Geneva,sans-serif',
  trebuchet: "'Trebuchet MS',Helvetica,sans-serif",
  georgia: 'Georgia,serif',
  times: "'Times New Roman',Times,serif",
};

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** A web address from the field named `label` (quoted in refusals so the page shows the field's label). */
function webUrl(value: string, label: string): string {
  const text = value.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new ToolError(`"${label}" is not a web address (got "${text}")`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ToolError(`"${label}" must be an http or https address (got "${text}")`);
  return withScheme;
}

/** What a reader sees for a link: the address without its scheme or a trailing slash. */
const shown = (url: string) => url.replace(/^https?:\/\//i, '').replace(/\/$/, '');

function hex(value: string, label: string): string {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) throw new ToolError(`"${label}" must be a hex colour such as #1a73e8`);
  const digits = match[1]!.length === 3 ? match[1]!.replace(/./g, '$&$&') : match[1]!;
  return `#${digits.toLowerCase()}`;
}

/** "LinkedIn https://..." or "LinkedIn: https://..." or a bare address, one per line. */
function readLinks(text: string): { label: string; url: string; bare: boolean }[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const match = /^(.+?)\s*[:|]?\s+((?:https?:\/\/)?\S+\.\S+)$/i.exec(line);
    if (match && match[1]!.trim() !== '' && !/[./]/.test(match[1]!)) return { label: match[1]!.trim(), url: webUrl(match[2]!, 'links'), bare: false };
    const url = webUrl(line, 'links');
    return { label: shown(url), url, bare: true };
  });
}

export const emailSignature: Engine = {
  id: 'email-signature',
  params: {
    input: { type: 'string', label: 'Your name', description: 'Your name, as it should appear at the top of the signature.', required: true },
    jobTitle: { type: 'string', description: 'Job title.', default: '' },
    company: { type: 'string', description: 'Company or organisation.', default: '' },
    phone: { type: 'string', description: 'Phone number, ideally in international form such as +44 20 7946 0000.', default: '' },
    mobile: { type: 'string', description: 'Mobile number.', default: '' },
    email: { type: 'string', description: 'Email address.', default: '' },
    website: { type: 'string', description: 'Website address.', default: '' },
    address: { type: 'text', description: 'Postal address; line breaks are kept.', default: '' },
    links: { type: 'text', description: 'Other links, one per line, as "Label https://address" (such as LinkedIn https://linkedin.com/in/you) or just the address.', default: '' },
    photoUrl: { type: 'string', description: 'Web address of a square photo or logo, shown at 80 x 80 pixels; it must already be online, because mail clients do not show pictures from your computer.', default: '' },
    accentColor: { type: 'string', description: 'Colour of the name and the dividing line, as hex.', default: '#1a73e8' },
    font: { type: 'enum', values: Object.keys(FONTS), description: 'Font, from the ones every mail client has.', default: 'arial' },
  },
  run(args) {
    const name = String(args.input).trim();
    if (name === '') throw new ToolError('The name is empty');
    const accent = hex(args.accentColor, 'accentColor');
    const font = FONTS[args.font as string]!;
    const clean = (key: string) => String(args[key] ?? '').trim();
    const email = clean('email');
    if (email && !EMAIL.test(email)) throw new ToolError(`"${email}" is not an email address`);
    const website = clean('website') ? webUrl(clean('website'), 'website') : '';
    const photo = clean('photoUrl') ? webUrl(clean('photoUrl'), 'photoUrl') : '';
    const links = readLinks(clean('links'));
    const address = clean('address').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const role = [clean('jobTitle'), clean('company')].filter(Boolean);
    const tel = (number: string) => `tel:${number.replace(/[^\d+]/g, '')}`;
    const link = (href: string, text: string) => `<a href="${escape(href)}" style="color:${accent};text-decoration:none;">${escape(text)}</a>`;

    // One table row per line of the signature.
    const rows: string[] = [];
    const row = (html: string, style = '') => rows.push(`<tr><td style="padding:0;${style}">${html}</td></tr>`);
    row(escape(name), `font-size:16px;font-weight:bold;color:${accent};`);
    if (role.length) row(role.map(escape).join(', '), 'color:#555555;');
    const contact: string[] = [];
    if (clean('phone')) contact.push(`<span style="color:#555555;">Phone</span> ${link(tel(clean('phone')), clean('phone'))}`);
    if (clean('mobile')) contact.push(`<span style="color:#555555;">Mobile</span> ${link(tel(clean('mobile')), clean('mobile'))}`);
    if (contact.length) row(contact.join(' &nbsp;|&nbsp; '), 'padding-top:6px;');
    if (email) row(link(`mailto:${email}`, email), contact.length ? '' : 'padding-top:6px;');
    if (website) row(link(website, shown(website)));
    if (address.length) row(address.map(escape).join('<br>'), 'color:#555555;padding-top:4px;');
    if (links.length) row(links.map(({ label, url }) => link(url, label)).join(' &nbsp;|&nbsp; '), 'padding-top:6px;');

    const details = `<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">${rows.join('')}</table>`;
    const cells = photo
      ? `<td style="padding:0 14px 0 0;vertical-align:top;"><img src="${escape(photo)}" width="80" height="80" alt="${escape(name)}" style="display:block;width:80px;height:80px;border:0;border-radius:40px;"></td>`
        + `<td style="padding:0 0 0 14px;vertical-align:top;border-left:2px solid ${accent};">${details}</td>`
      : `<td style="padding:0 0 0 12px;vertical-align:top;border-left:2px solid ${accent};">${details}</td>`;
    const html = `<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:${font};font-size:14px;line-height:1.4;color:#222222;"><tr>${cells}</tr></table>`;

    const plain = [
      name,
      role.join(', '),
      clean('phone') && `Phone: ${clean('phone')}`,
      clean('mobile') && `Mobile: ${clean('mobile')}`,
      email && `Email: ${email}`,
      website && `Web: ${shown(website)}`,
      ...address,
      ...links.map(({ label, url, bare }) => (bare ? url : `${label}: ${url}`)),
    ].filter(Boolean).join('\n');
    return { text: html, data: { html, plainText: `-- \n${plain}` } };
  },
};
