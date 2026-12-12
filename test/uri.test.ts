import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';

const platform = await nodePlatform();
const call = async (id: string, args: Record<string, unknown>) => runTool(getTool(id)!, args, platform);

// A lone UTF-16 surrogate has no UTF-8 form, so encodeURIComponent threw a bare URIError.
const lone = 'x\uD800y';

test('tools that percent-encode refuse a lone surrogate, naming the field', async () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ['url-encode', { input: lone }, 'The input'],
    ['utm-builder', { input: 'https://example.com', source: 'news', medium: lone }, '"medium"'],
    ['upi-qr', { input: 'shop@okhdfcbank', name: lone }, 'The payee name'],
    ['upi-qr', { input: 'shop@okhdfcbank', name: 'Shop', note: lone }, 'The note'],
    ['badge-generator', { label: 'build', message: lone }, 'The message'],
    ['mailto-generator', { to: 'a@example.com', subject: lone }, 'The subject'],
    ['whatsapp-link', { phone: '+44 7700 900123', message: lone }, 'The message'],
    ['otpauth-qr', { secret: 'JBSWY3DPEHPK3PXP', account: lone }, 'The account'],
    ['otpauth-qr', { secret: 'JBSWY3DPEHPK3PXP', account: 'a', issuer: lone }, 'The issuer'],
  ];
  for (const [id, args, what] of cases) {
    await assert.rejects(call(id, args), (e: unknown) => e instanceof ToolError && e.message.startsWith(`${what} contains a lone surrogate (U+D800, character 2)`), id);
  }
});

test('whole surrogate pairs still encode', async () => {
  assert.equal((await call('url-encode', { input: 'a b\u{1F600}' })).text, 'a%20b%F0%9F%98%80');
  assert.ok((await call('whatsapp-link', { phone: '', message: 'hi \u{1F600}' })).text.startsWith('https://wa.me/?text=hi%20%F0%9F%98%80'));
});
