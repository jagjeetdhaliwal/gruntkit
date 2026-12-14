import type { Engine } from '../../registry.ts';
import { userRegExp } from '../patterns.ts';
import { graphemes } from './shared.ts';
import { findEmails, findIps, findPhones, findUrls, type Found } from './extract.ts';

const CARD = /(?<![\p{L}\p{N}_])\d(?:[ -]?\d){12,18}(?![\p{L}\p{N}_])/gu;

/** Luhn checksum, as used by payment card numbers. */
export function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return digits.length > 0 && sum % 10 === 0;
}

const findCards = (text: string): Found[] =>
  [...text.matchAll(CARD)].map((m) => ({ index: m.index, text: m[0] })).filter((m) => luhnValid(m.text.replace(/\D/g, '')));

// A letter, mark or digit: what a whole-word term may not touch.
const WORD_LEFT = '(?<![\\p{L}\\p{M}\\p{N}])';
const WORD_RIGHT = '(?![\\p{L}\\p{M}\\p{N}])';
const WORD_EDGE = /[\p{L}\p{M}\p{N}]/u;

function findTerms(text: string, terms: string[], wholeWords: boolean): Found[] {
  // Longest first, so a term inside another does not pre-empt it.
  const alternatives = [...terms].sort((a, b) => b.length - a.length).map((term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
    if (!wholeWords) return escaped;
    // A boundary is only needed on a side that is itself a letter or digit ("@ada" may follow a space or not).
    const chars = [...term];
    return (WORD_EDGE.test(chars[0] ?? '') ? WORD_LEFT : '') + escaped + (WORD_EDGE.test(chars.at(-1) ?? '') ? WORD_RIGHT : '');
  });
  return [...text.matchAll(userRegExp(alternatives.join('|'), 'giu', '"terms"'))].map((m) => ({ index: m.index, text: m[0] }));
}

/**
 * The text in NFC, with a way back: `from(i)` and `to(i)` give the original offsets where the
 * normalised range starting or ending at i begins and ends. Each user-perceived character is
 * normalised on its own, so a range always maps to whole original characters.
 */
function normalised(text: string): { text: string; from: (i: number) => number; to: (i: number) => number } {
  const nfc = text.normalize('NFC');
  if (nfc === text) return { text, from: (i) => i, to: (i) => i };
  let out = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const char of graphemes(text)) {
    const n = char.normalize('NFC');
    for (let i = 0; i < n.length; i++) { starts.push(at); ends.push(at + char.length); }
    out += n;
    at += char.length;
  }
  return { text: out, from: (i) => starts[i] ?? text.length, to: (i) => ends[i - 1] ?? 0 };
}

const flag = (description: string, enabled: boolean) => ({ type: 'boolean', description, default: enabled }) as const;

// Digit runs the phone pattern finds: dates are left alone, and runs that do not look like a phone number (an order
// number, a US social security number) are still redacted but labelled NUMBER, so the label does not mislead.
const DATE = /^(?:\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|[12]\d|3[01])[.-](?:0[1-9]|1[0-2])[.-]\d{4})$/;
const phoneLike = (text: string): boolean =>
  /^[+(]/.test(text) || (!/^\d{3}-\d{2}-\d{4}$/.test(text) && /[ .()-]/.test(text)) || /^0\d{9,10}$/.test(text);
const digitRuns = (text: string): Found[] => findPhones(text).filter((m) => !DATE.test(m.text));

// Labels in order of precedence: when matches overlap, the first kind listed names the whole span.
const KINDS = [
  { key: 'url', label: 'URL', option: 'urls', find: findUrls },
  { key: 'email', label: 'EMAIL', option: 'emails', find: findEmails },
  { key: 'card', label: 'CARD', option: 'cards', find: findCards },
  { key: 'ip', label: 'IP', option: 'ips', find: findIps },
  { key: 'phone', label: 'PHONE', option: 'phones', find: (text: string) => digitRuns(text).filter((m) => phoneLike(m.text)) },
  { key: 'number', label: 'NUMBER', option: 'phones', find: (text: string) => digitRuns(text).filter((m) => !phoneLike(m.text)) },
] as const;

export const redact: Engine = {
  id: 'text-redact',
  params: {
    input: { type: 'text', description: 'The text to redact.', required: true },
    terms: { type: 'text', description: 'Extra words or phrases to redact, one per line, matched literally, ignoring case and Unicode normalisation (é typed either way).', default: '' },
    wholeWords: flag('Match terms only as whole words, so "Ann" does not hit "annual"; off: anywhere, even inside a longer word.', true),
    emails: flag('Redact email addresses.', true),
    urls: flag('Redact http, https, ftp and www links.', false),
    cards: flag('Redact runs of 13 to 19 digits (spaces or hyphens allowed) that pass the Luhn check.', true),
    ips: flag('Redact IPv4 addresses.', true),
    phones: flag('Redact phone-like digit groups of 7 to 15 digits. Runs that do not look like a phone number (an order number, a US SSN) are labelled [NUMBER]; dates such as 2025-12-06 are left as they are.', true),
    style: { type: 'enum', values: ['label', 'block'], description: 'label: replace with a tag such as [EMAIL]; block: replace each character with a full block.', default: 'label' },
  },
  run(args) {
    const original: string = args.input;
    const norm = normalised(original);
    const terms = [...new Set<string>(args.terms.split(/\r\n|\r|\n/).map((term: string) => term.trim().normalize('NFC')).filter(Boolean))];
    const finders: { key: string; label: string; find: (text: string) => Found[] }[] = [];
    for (const kind of KINDS) if (args[kind.option]) finders.push(kind);
    if (terms.length > 0) finders.push({ key: 'terms', label: 'REDACTED', find: (t) => findTerms(t, terms, args.wholeWords !== false) });

    // Every pattern looks at the whole original text, so one match cannot hide part of another
    // (a term inside an email address); overlapping matches are then joined into one span.
    const spans: { start: number; end: number; rank: number }[] = [];
    finders.forEach((finder, rank) => {
      for (const m of finder.find(norm.text)) {
        if (m.text.length > 0) spans.push({ start: norm.from(m.index), end: norm.to(m.index + m.text.length), rank });
      }
    });
    spans.sort((a, b) => a.start - b.start || b.end - a.end);
    const merged: typeof spans = [];
    for (const span of spans) {
      const last = merged[merged.length - 1];
      if (last && span.start < last.end) {
        last.end = Math.max(last.end, span.end);
        last.rank = Math.min(last.rank, span.rank);
      } else merged.push({ ...span });
    }

    const counts: Record<string, number> = Object.fromEntries(finders.map((f) => [f.key, 0]));
    let text = '';
    let last = 0;
    for (const span of merged) {
      const finder = finders[span.rank]!;
      counts[finder.key] = (counts[finder.key] ?? 0) + 1;
      const covered = original.slice(span.start, span.end);
      text += original.slice(last, span.start) + (args.style === 'block' ? '█'.repeat(graphemes(covered).length) : `[${finder.label}]`);
      last = span.end;
    }
    text += original.slice(last);
    return { text, data: { redactions: merged.length, counts } };
  },
};
