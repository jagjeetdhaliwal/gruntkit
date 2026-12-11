import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PHONE_LIBRARY, phoneInfo } from '../src/engines/data/phone.ts';
import { runTool } from '../src/registry.ts';
import { resolveTool } from '../src/tools.ts';

const call = async (id: string, args: Record<string, unknown>) => {
  const { tool, preset } = resolveTool(id)!;
  return runTool(tool, { ...preset, ...args });
};

test('the library version is pinned to the one the examples were written against', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { dependencies: Record<string, string> };
  assert.equal(`libphonenumber-js ${pkg.dependencies['libphonenumber-js']}`, PHONE_LIBRARY);
});

test('phoneInfo gives every format, the country and the type', async () => {
  assert.deepEqual(await phoneInfo('  07400 123456 ext. 45 ', 'GB'), {
    input: '07400 123456 ext. 45', valid: true, possible: true,
    e164: '+447400123456', international: '+44 7400 123456 x45', national: '07400 123456 x45', rfc3966: 'tel:+447400123456;ext=45',
    country: 'GB', countryName: 'United Kingdom', callingCode: '44', type: 'mobile', extension: '45',
  });
  const us = await phoneInfo('(212) 555-0199', 'US');
  assert.equal(us.national, '(212) 555-0199');
  assert.equal(us.type, 'fixed line or mobile');
  // A + number keeps its own country whatever the default.
  assert.equal((await phoneInfo('+49 30 901820', 'US')).country, 'DE');
});

test('phoneInfo explains why a number is not valid', async () => {
  const reason = async (text: string, country?: 'GB' | 'US') => (await phoneInfo(text, country)).reason;
  assert.equal(await reason('12', 'GB'), 'too short for United Kingdom');
  assert.equal(await reason('+44 20 7946 0958 1234'), 'too long for +44');
  assert.equal(await reason('+1 555 123 4567'), 'right length, but not in any number range allocated for +1');
  assert.equal(await reason('020 7946 0958'), 'no country: start with + and the country calling code, or choose a default country');
  assert.equal(await reason('+999 123 456'), 'the digits after + do not begin with a country calling code in use');
  assert.equal(await reason('phone me'), 'not a phone number (no digits)');
  // An invalid but possible number still gets formats; an impossible one does not.
  assert.equal((await phoneInfo('+1 555 123 4567')).e164, '+15551234567');
  assert.equal((await phoneInfo('12', 'GB')).e164, undefined);
});

test('00 reads as an international prefix only when there is no default country', async () => {
  assert.equal((await phoneInfo('0044 20 7946 0958')).e164, '+442079460958');
  assert.equal((await phoneInfo('00 44 20 7946 0958', 'DE')).e164, '+442079460958');
});

test('single-format output keeps one line per input line, blank lines included', async () => {
  const result = await call('phone-number-formatter', { input: '020 7946 0958\n\nnope\n07400 123456\n', country: 'gb', output: 'national' });
  assert.equal(result.text, '020 7946 0958\n\ninvalid: not a phone number (no digits)\n07400 123456');
  assert.deepEqual((result.data as { count: number; valid: number }).count, 3);
  await assert.rejects(call('phone-number-formatter', { input: ' \n ' }), /at least one phone number/);
  await assert.rejects(call('phone-number-formatter', { input: '1', country: 'XX' }), /Unknown country "XX"/);
});

test('the aliases preset the output they name', async () => {
  assert.equal((await call('e164-formatter', { input: '(212) 555-0199', country: 'US' })).text, '+12125550199');
  assert.equal((await call('international-phone-format', { input: '(212) 555-0199', country: 'US' })).text, '+1 212 555 0199');
  assert.equal((await call('phone-number-validator', { input: '0800 123 4567', country: 'GB' })).text, 'valid     +44 800 123 4567 (GB, toll free)');
  assert.equal((await call('phone-number-extractor', { input: 'ring +44 20 7946 0958' })).text, '+442079460958');
});

test('the extractor skips fragments of invalid international numbers, and dedupes by number', async () => {
  const text = 'A: +1 (555) 123-4567. B: 020 7946 0958, again +44 (0)20 7946 0958. C: +44 7400 123456 x7.';
  const found = await call('extract-phone-numbers', { input: text, country: 'GB' });
  assert.equal(found.text, '+442079460958\n+447400123456');
  const data = found.data as { numbers: { input: string; index: number; extension?: string }[] };
  assert.equal(text.slice(data.numbers[0]!.index).startsWith(data.numbers[0]!.input), true);
  assert.equal(data.numbers[1]!.extension, '7');
  assert.equal((await call('extract-phone-numbers', { input: text, country: 'GB', unique: false, format: 'rfc3966' })).text,
    'tel:+442079460958\ntel:+442079460958\ntel:+447400123456;ext=7');
  assert.equal((await call('extract-phone-numbers', { input: 'Dated 2024-01-02, invoice 98765432, total 1,234.56' , country: 'US' })).text, '');
});
