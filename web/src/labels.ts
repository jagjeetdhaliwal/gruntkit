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

/** The label of a form field: the readable name, marked when the tool cannot run without it. */
export const fieldLabel = (key: string, param: Param): string => {
  const name = param.label ?? humanName(key);
  return param.required ? `${name} (required)` : name;
};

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
