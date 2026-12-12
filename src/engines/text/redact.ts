import type { Engine } from '../../registry.ts';
import { userRegExp } from '../patterns.ts';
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

function findTerms(text: string, terms: string[]): Found[] {
  // Longest first, so a term inside another does not pre-empt it.
  const escaped = [...terms].sort((a, b) => b.length - a.length).map((term) => term.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&'));
  return [...text.matchAll(userRegExp(escaped.join('|'), 'giu', '"terms"'))].map((m) => ({ index: m.index, text: m[0] }));
}

const flag = (description: string, enabled: boolean) => ({ type: 'boolean', description, default: enabled }) as const;

export const redact: Engine = {
  id: 'text-redact',
  params: {
    input: { type: 'text', description: 'The text to redact.', required: true },
    terms: { type: 'text', description: 'Extra words or phrases to redact, one per line, matched literally and ignoring case.', default: '' },
    emails: flag('Redact email addresses.', true),
    urls: flag('Redact http, https, ftp and www links.', false),
    cards: flag('Redact runs of 13 to 19 digits (spaces or hyphens allowed) that pass the Luhn check.', true),
    ips: flag('Redact IPv4 addresses.', true),
    phones: flag('Redact phone-like digit groups of 7 to 15 digits.', true),
    style: { type: 'enum', values: ['label', 'block'], description: 'label: replace with a tag such as [EMAIL]; block: replace each character with a full block.', default: 'label' },
  },
  run(args) {
    let text: string = args.input;
    const counts: Record<string, number> = {};
    const pass = (label: string, find: (text: string) => Found[], key = label.toLowerCase()) => {
      const found = find(text);
      let out = '';
      let last = 0;
      for (const match of found) {
        if (match.index < last) continue;
        out += text.slice(last, match.index) + (args.style === 'block' ? '█'.repeat([...match.text].length) : `[${label}]`);
        last = match.index + match.text.length;
      }
      text = out + text.slice(last);
      counts[key] = found.length;
    };
    const terms: string[] = args.terms.split(/\r\n|\r|\n/).map((term: string) => term.trim()).filter(Boolean);
    // Each pass sees the output of the one before, so a match is never redacted twice.
    if (terms.length > 0) pass('REDACTED', (t) => findTerms(t, terms), 'terms');
    if (args.urls) pass('URL', findUrls);
    if (args.emails) pass('EMAIL', findEmails);
    if (args.cards) pass('CARD', findCards);
    if (args.ips) pass('IP', findIps);
    if (args.phones) pass('PHONE', findPhones);
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    return { text, data: { redactions: total, counts } };
  },
};
