// How tool parameters are named on the page: kept apart from tool-page.ts (which needs a DOM) so tests in Node can
// find fields by the same labels.
import type { Param } from '../../src/registry.ts';

/** Short words in parameter names that are written in capitals (or another fixed way) in a label. */
const SPELLED: Record<string, string> = {
  kb: 'KB', mb: 'MB', gb: 'GB', url: 'URL', urls: 'URLs', id: 'ID', ids: 'IDs', json: 'JSON', csv: 'CSV', tsv: 'TSV', svg: 'SVG',
  pdf: 'PDF', pdfs: 'PDFs', html: 'HTML', css: 'CSS', dpi: 'DPI', ppi: 'PPI', fps: 'FPS', ip: 'IP', utc: 'UTC', iso: 'ISO', rgb: 'RGB',
  rgba: 'RGBA', hsl: 'HSL', cmyk: 'CMYK', api: 'API', uuid: 'UUID', jwt: 'JWT', sql: 'SQL', xml: 'XML', yaml: 'YAML', png: 'PNG',
  jpeg: 'JPEG', jpg: 'JPEG', gif: 'GIF', webp: 'WebP', avif: 'AVIF', mp3: 'MP3', mp4: 'MP4', gps: 'GPS', http: 'HTTP', dns: 'DNS',
  utf8: 'UTF-8', ascii: 'ASCII', pin: 'PIN', iban: 'IBAN', vat: 'VAT', ocr: 'OCR', ltv: 'LTV', cac: 'CAC', roi: 'ROI', roas: 'ROAS', cpc: 'CPC', cpm: 'CPM', ctr: 'CTR', gst: 'GST', mrr: 'MRR', arr: 'ARR', ebitda: 'EBITDA', bom: 'byte order mark', doi: 'DOI', isbn: 'ISBN', issn: 'ISSN', pmid: 'PMID', exif: 'EXIF', bpm: 'BPM', db: 'dB', hz: 'Hz',
  khz: 'kHz', rtl: 'right-to-left', gfm: 'GitHub Markdown', ttl: 'TTL', mime: 'MIME', regex: 'regex', crlf: 'CR LF', lf: 'LF',
  wcag: 'WCAG', bmi: 'BMI', apr: 'APR', qr: 'QR', ssid: 'SSID', ics: 'ICS', srt: 'SRT', vtt: 'VTT', ui: 'UI', os: 'OS',
};

/** A parameter name as a person reads it: fontSize is "Font size", maxKb is "Max KB", asOf is "As of". */
export function humanName(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(/[\s_-]+/).filter(Boolean);
  const text = words.map((word) => SPELLED[word.toLowerCase()] ?? word.toLowerCase()).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A parameter's name as the form shows it: its own label when it has one, otherwise its key read as words. */
export const paramName = (key: string, param: Param): string => param.label ?? humanName(key);

/** The label of a form field: the readable name, marked when the tool cannot run without it. */
export const fieldLabel = (key: string, param: Param): string => {
  const name = paramName(key, param);
  return param.required ? `${name} (required)` : name;
};

/** When a field matters: only for some values of a choice (shape, mode), or never (a "Not used:" option). */
export type FieldCondition = { never: true } | { on: string; show?: string[]; hide?: string[] };

/**
 * Reads, from the descriptions, which fields belong to which choice, so the page can hide the ones that do
 * nothing for the current one: "For mode replace: …", "create: … extract: …", "Length (rectangle)", "Angle of a
 * sector", "ignored by radial", "not used by simplify". Required fields and file fields are always shown.
 */
export function fieldCondition(key: string, param: Param, params: Record<string, Param>): FieldCondition | undefined {
  if (/^Not used:/.test(param.description)) return { never: true };
  if (param.required || param.type === 'file') return undefined;
  const text = param.description;
  // "Second value, as for a." goes with a.
  const like = /\bas for (\w+)\.?$/.exec(text)?.[1];
  if (like && like !== key && params[like]) return fieldCondition(like, params[like]!, params);
  // A value as written in prose: regular-polygon is also "regular polygon".
  const word = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/-/g, '[- ]');
  for (const [on, choice] of Object.entries(params)) {
    if (on === key || choice.type !== 'enum' || !choice.values || choice.values.length < 2) continue;
    const values = choice.values;
    const named = (list: string) => list.split(/,\s*|\s+and\s+|\s+or\s+/).map((part) => part.trim().replace(/\s+/g, '-').toLowerCase())
      .filter((part) => values.includes(part));
    // "not used by simplify", "ignored by radial", "not needed for round": hidden for those.
    const hide = [...text.matchAll(/\b(?:not used|ignored|not needed) (?:by|for) ([a-z0-9 ,-]+?)(?=[.;)]|$| schemes?\b)/gi)].flatMap((m) => named(m[1]!));
    // Sentence-start prefixes: "For mode replace:", "create:", "For css and scss:".
    const prefixed = [...text.matchAll(/(?:^|[.;]\s+)(?:For (?:mode )?|With [a-z]+ )?([a-z0-9-]+(?:(?:,\s*|\s+and\s+)[a-z0-9-]+)*)(?: mode)?:/g)].flatMap((m) => named(m[1]!));
    let show = prefixed;
    // Only for picking a shape or scheme: values in brackets, "(square, regular polygon)", or after "of a" / "for".
    if (!show.length && /^(shape|scheme|type)$/.test(on) && !values.includes('auto')) {
      const listed = [...text.matchAll(/\(([^()]*)\)/g)].flatMap((m) => m[1]!.split(/[,;]\s*|\s+or\s+/).map((part) => part.trim().toLowerCase())
        .map((part) => values.find((value) => new RegExp(`^${word(value)}(?: [a-z]+)?$`).test(part))).filter((value): value is string => !!value));
      // ("empty for none" says how to leave it out, not when it applies.)
      const phrased = values.filter((value) => new RegExp(`(?<!empty )\\b(?:an?|for) (?:[a-z-]+, )*(?:[a-z-]+ and )?${word(value)}(?![\\w-])`, 'i').test(text));
      show = [...new Set([...listed, ...phrased])];
    }
    show = show.filter((value) => !hide.includes(value));
    if (show.length && show.length < values.length) return { on, show };
    if (hide.length && hide.length < values.length) return { on, hide };
  }
  return undefined;
}

/**
 * Text written for agents (descriptions, refusals) names options by their parameter names: `lower "strength"`,
 * `Give "customDelimiter"`, `when false`. On the page each quoted name becomes the field's visible label, and
 * true/false become ticked/unticked for checkboxes.
 */
export function forPeople(text: string, params: Record<string, { type: string; label?: string }>, checkbox = false): string {
  let out = text.replace(/"([A-Za-z][A-Za-z0-9]*)"/g, (whole, key: string) => (key in params ? `“${params[key]?.label ?? humanName(key)}”` : whole));
  // Unquoted camelCase names ("accentColor must be…") too; single plain words are left, as they read as English.
  out = out.replace(/(?<![\p{L}\p{N}“"])([a-z]+[A-Z][A-Za-z0-9]*)(?![\p{L}\p{N}"”])/gu, (whole, key: string) => (key in params ? `“${params[key]?.label ?? humanName(key)}”` : whole));
  if (checkbox) out = out.replace(/\b(when|if) (true|false)\b/gi, (_, word: string, value: string) => `${word} ${value.toLowerCase() === 'true' ? 'ticked' : 'unticked'}`);
  return out;
}

/**
 * The fields a tool's form shows as its page opens, in order, each under the label it has there: what a page built
 * ahead of time lists under "Input" until the form itself is drawn in that place. Options that send something over
 * the network or are for agents only have no field; a field that does nothing for the choice the form opens with is
 * hidden (see fieldCondition). `preset` is what the page's name sets (an alias page starts from those values).
 */
export function openingFields(params: Record<string, Param>, preset: Record<string, unknown> = {}): { key: string; label: string }[] {
  const onForm = (param: Param) => !param.online && !param.agentOnly;
  return Object.entries(params).filter(([key, param]) => {
    if (!onForm(param)) return false;
    const when = fieldCondition(key, param, params);
    if (!when) return true;
    if ('never' in when) return false;
    const choice = params[when.on];
    if (!choice || !onForm(choice)) return true;
    // A list opens on the value the page sets, else the tool's default, else its first choice.
    const set = preset[when.on] ?? choice.default;
    const value = choice.values?.includes(String(set)) ? String(set) : choice.values?.[0] ?? '';
    return when.show ? when.show.includes(value) : !when.hide!.includes(value);
  }).map(([key, param]) => ({ key, label: param.type === 'boolean' ? paramName(key, param) : fieldLabel(key, param) }));
}

/**
 * A refusal as the page words it for a person: the tool's own message with option names as the form labels them,
 * and, for a refusal of one field, without the tool's id in front and with a capital first letter.
 */
export function refusalText(toolId: string, message: string, params: Record<string, Param>, field?: { key: string; empty: boolean }): string {
  if (!field) return forPeople(message, params);
  const param = params[field.key];
  const label = `“${param ? paramName(field.key, param) : humanName(field.key)}”`;
  if (field.empty) return param?.type === 'file' ? `Choose a file for ${label}.` : `Enter a value for ${label}.`;
  const text = forPeople(message.replace(`${toolId}: `, ''), params);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
