import { ToolError, type Engine } from '../../registry.ts';
import { decodeWords } from '../office/mime.ts';

// Reads the headers of an email that the user pastes (from "Show original" or
// "View source"): the path through mail servers from the Received lines with
// the delay at each hop, the SPF, DKIM and DMARC results the receiving server
// recorded, and mismatches that phishing often shows. Nothing is looked up:
// DNS records, IP owners and signatures are not checked here.

type Header = [name: string, value: string];

function parseHeaders(text: string): Header[] {
  // The headers end at the first blank line; anything after is the body.
  const head = text.replace(/^﻿/, '').split(/\r?\n\r?\n/)[0]!;
  const out: Header[] = [];
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && out.length) out[out.length - 1]![1] += ` ${line.trim()}`;
    else {
      const colon = line.indexOf(':');
      if (colon > 0 && /^[\x21-\x39\x3b-\x7e]+$/.test(line.slice(0, colon))) out.push([line.slice(0, colon), line.slice(colon + 1).trim()]);
    }
  }
  return out;
}

const all = (headers: Header[], name: string) => headers.filter(([n]) => n.toLowerCase() === name).map(([, v]) => v);
const first = (headers: Header[], name: string) => all(headers, name)[0];

/** The address inside "Name <addr>" or a bare address, lower-cased. */
function address(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const angle = /<([^>]*)>/.exec(value);
  const raw = (angle ? angle[1]! : value).trim();
  const match = /[^\s<>"(),;:]+@[^\s<>"(),;:]+/.exec(raw);
  return match?.[0].toLowerCase().replace(/\.$/, '');
}
const domainOf = (addr: string | undefined) => addr?.slice(addr.lastIndexOf('@') + 1);

/** Registrable-ish domain: the last two labels, or three under common two-part suffixes. */
function orgDomain(domain: string | undefined): string | undefined {
  if (!domain) return undefined;
  const labels = domain.toLowerCase().split('.').filter(Boolean);
  const twoPart = /^(co|com|net|org|gov|ac|edu)\.[a-z]{2}$/.test(labels.slice(-2).join('.'));
  return labels.slice(twoPart ? -3 : -2).join('.');
}

interface Hop { from?: string; by?: string; with?: string; ip?: string; date?: string; time?: number; delaySeconds?: number }

function parseReceived(value: string): Hop {
  const datePart = value.includes(';') ? value.slice(value.lastIndexOf(';') + 1).trim() : '';
  const clauses = value.includes(';') ? value.slice(0, value.lastIndexOf(';')) : value;
  const word = (key: string) => new RegExp(`(?:^|\\s)${key}\\s+([^\\s;()]+)`, 'i').exec(clauses)?.[1];
  const ip = /\[(?:IPv6:)?([0-9a-f.:]+)\]/i.exec(clauses)?.[1] ?? /\(([0-9]{1,3}(?:\.[0-9]{1,3}){3})\)/.exec(clauses)?.[1];
  const time = datePart ? Date.parse(datePart.replace(/\s*\([^)]*\)\s*$/, '')) : NaN;
  return { from: word('from'), by: word('by'), with: word('with'), ip, date: datePart || undefined, time: Number.isNaN(time) ? undefined : time };
}

function authResults(values: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const value of values) {
    for (const method of ['spf', 'dkim', 'dmarc', 'arc', 'compauth']) {
      const match = new RegExp(`(?:^|[;\\s])${method}=([a-z]+)`, 'i').exec(value);
      if (match && !out[method]) out[method] = match[1]!.toLowerCase();
    }
  }
  return out;
}

const isPrivate = (ip: string) => /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip);

function duration(seconds: number): string {
  const s = Math.round(seconds);
  if (Math.abs(s) < 60) return `${s} s`;
  if (Math.abs(s) < 3600) return `${Math.floor(s / 60)} min ${Math.abs(s % 60)} s`;
  return `${Math.floor(s / 3600)} h ${Math.abs(Math.floor((s % 3600) / 60))} min`;
}

export const emailHeaders: Engine = {
  id: 'email-headers',
  params: {
    input: { type: 'text', description: 'The full headers of one email, as shown by "Show original" (Gmail), "View message source" (Outlook) or "View source" (Apple Mail). The body may follow; it is ignored.', required: true },
  },
  run({ input }) {
    const headers = parseHeaders(String(input));
    if (headers.length === 0) throw new ToolError('No headers found: paste lines such as "Received: ..." and "From: ..." from the message source');
    const from = first(headers, 'from');
    const fromAddr = address(from);
    const returnPath = address(first(headers, 'return-path'));
    const replyTo = address(first(headers, 'reply-to'));
    const messageId = first(headers, 'message-id');
    const subject = first(headers, 'subject');
    const auth = authResults([...all(headers, 'authentication-results'), ...all(headers, 'arc-authentication-results')]);
    const receivedSpf = first(headers, 'received-spf');
    if (receivedSpf && !auth.spf) auth.spf = /^\s*([a-z]+)/i.exec(receivedSpf)?.[1]?.toLowerCase() ?? '';
    const dkim = all(headers, 'dkim-signature').map((v) => ({ domain: /(?:^|;)\s*d=([^;\s]+)/.exec(v)?.[1], selector: /(?:^|;)\s*s=([^;\s]+)/.exec(v)?.[1], algorithm: /(?:^|;)\s*a=([^;\s]+)/.exec(v)?.[1] }));

    // Received lines are added on top, so the oldest hop is last.
    const hops = all(headers, 'received').map(parseReceived).reverse();
    for (let i = 1; i < hops.length; i++) {
      const [before, after] = [hops[i - 1]!.time, hops[i]!.time];
      if (before !== undefined && after !== undefined) hops[i]!.delaySeconds = (after - before) / 1000;
    }
    const originIp = hops.map((h) => h.ip).find((ip) => ip && !isPrivate(ip)) ?? first(headers, 'x-originating-ip')?.replace(/[[\]]/g, '');
    const dated = hops.filter((h) => h.time !== undefined);
    const total = dated.length > 1 ? (dated[dated.length - 1]!.time! - dated[0]!.time!) / 1000 : undefined;

    const warnings: string[] = [];
    const fromOrg = orgDomain(domainOf(fromAddr));
    if (auth.spf && !['pass', 'neutral', 'none'].includes(auth.spf)) warnings.push(`SPF ${auth.spf}: the sending server is not one the envelope sender's domain allows`);
    if (auth.dkim && auth.dkim !== 'pass') warnings.push(`DKIM ${auth.dkim}: the signature did not verify, or there was none`);
    if (auth.dmarc && auth.dmarc !== 'pass') warnings.push(`DMARC ${auth.dmarc}: the From domain's policy was not met`);
    if (!auth.spf && !auth.dkim && !auth.dmarc) warnings.push('No Authentication-Results header: the receiving server\'s SPF, DKIM and DMARC verdicts are not in the pasted text');
    if (fromOrg && replyTo && orgDomain(domainOf(replyTo)) !== fromOrg) warnings.push(`Reply-To (${replyTo}) is on a different domain from From (${fromAddr}): replies go somewhere else`);
    if (fromOrg && returnPath && orgDomain(domainOf(returnPath)) !== fromOrg) warnings.push(`Return-Path (${returnPath}) is on a different domain from From; normal for mailing services, suspicious for a bank or a colleague`);
    if (fromOrg && dkim.length && !dkim.some((d) => d.domain && orgDomain(d.domain) === fromOrg)) warnings.push(`No DKIM signature is from the From domain (${fromOrg}); signed by ${dkim.map((d) => d.domain).join(', ')}`);
    const display = from ? decodeWords(from.replace(/<[^>]*>/, '')).replace(/["']/g, '').trim() : '';
    const shownAddress = /[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}/i.exec(display)?.[0]?.toLowerCase();
    if (shownAddress && fromAddr && shownAddress !== fromAddr) warnings.push(`The From display name shows the address ${shownAddress}, but the real sender is ${fromAddr}`);
    if (messageId && fromOrg) {
      const idDomain = orgDomain(/@([^>\s]+)/.exec(messageId)?.[1]);
      if (idDomain && idDomain !== fromOrg) warnings.push(`Message-ID was made by ${idDomain}, not the From domain (common with mail services, worth a look otherwise)`);
    }
    if (hops.some((h) => h.delaySeconds !== undefined && h.delaySeconds < -60)) warnings.push('A server\'s clock was behind an earlier hop\'s; delays may be inaccurate');

    const lines: string[] = [];
    if (subject) lines.push(`Subject: ${decodeWords(subject)}`);
    if (from) lines.push(`From: ${decodeWords(from)}`);
    const to = first(headers, 'to');
    if (to) lines.push(`To: ${decodeWords(to)}`);
    const date = first(headers, 'date');
    if (date) lines.push(`Date: ${date}`);
    if (returnPath) lines.push(`Return-Path: ${returnPath}`);
    if (replyTo) lines.push(`Reply-To: ${replyTo}`);
    if (messageId) lines.push(`Message-ID: ${messageId}`);
    lines.push('', `Authentication: SPF ${auth.spf ?? 'not recorded'}, DKIM ${auth.dkim ?? 'not recorded'}, DMARC ${auth.dmarc ?? 'not recorded'}`);
    for (const d of dkim) lines.push(`DKIM signature: d=${d.domain ?? '?'} s=${d.selector ?? '?'}${d.algorithm ? ` a=${d.algorithm}` : ''}`);
    if (originIp) lines.push(`Earliest public IP: ${originIp}`);
    lines.push('', `Route (${hops.length} hop${hops.length === 1 ? '' : 's'}, oldest first${total !== undefined ? `, ${duration(total)} in all` : ''}):`);
    hops.forEach((h, i) => {
      lines.push(`${i + 1}. ${h.from ?? '?'}${h.ip && !h.from?.includes(h.ip) ? ` [${h.ip}]` : ''} -> ${h.by ?? '?'}${h.with ? ` with ${h.with}` : ''}${h.delaySeconds !== undefined ? `  (+${duration(h.delaySeconds)})` : ''}`);
      if (h.date) lines.push(`   ${h.date}`);
    });
    lines.push('', warnings.length ? 'Worth checking:' : 'No warning signs in these headers.', ...warnings.map((w) => `- ${w}`));
    return {
      text: lines.join('\n'),
      data: { subject: subject ? decodeWords(subject) : undefined, from: fromAddr, returnPath, replyTo, messageId, authentication: auth, dkim, originIp, hops, totalSeconds: total, warnings },
    };
  },
};
