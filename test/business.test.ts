import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveTool } from '../src/tools.ts';
import { runTool } from '../src/registry.ts';
import { gstinCheck, mod10Recursive } from '../src/engines/business/codes.ts';

const run = async (id: string, args: Record<string, unknown>) => {
  const found = resolveTool(id)!;
  return (await runTool(found.tool, { ...found.preset, ...args })).data as Record<string, any>;
};

test('equity splits and cap tables always add up to 100%', async () => {
  for (const scores of ['A: 1, 1, 1\nB: 1, 1, 1\nC: 1, 1, 1', 'A: 3, 7, 2\nB: 9, 1, 5\nC: 4, 4, 4']) {
    const { split } = await run('equity-split', { factors: 'x, 1\ny, 3\nz, 7', scores });
    assert.equal(Math.round(split.reduce((sum: number, f: { percent: number }) => sum + f.percent, 0) * 100), 10000);
  }
  const { holders, totalShares } = await run('cap-table', { holders: 'A, 1000000\nB, 333333', rounds: 'Seed, 750000, 3000000, 15\nSeries A, 4000000, 16000000, 18' });
  assert.equal(holders.reduce((sum: number, h: { shares: number }) => sum + h.shares, 0), totalShares);
  assert.ok(Math.abs(holders.find((h: { name: string }) => h.name === 'Option pool').percent - 18) < 0.001);
});

test('take-home pay never falls as gross pay rises, except by the cess in India\'s marginal-relief bands', async () => {
  for (const rates of ['uk-2025-26', 'uk-scotland-2025-26', 'india-new-2025-26']) {
    let last = -1;
    for (let gross = 0; gross <= 3000000; gross += 25000) {
      const { netAnnual } = await run('take-home-pay', { grossAnnual: gross, rates });
      // In India the 4% cess is added after marginal relief, so tax can take 104% of a small rise.
      assert.ok(netAnnual >= last - (rates.startsWith('india') ? 0.04 * 25000 : 0), `${rates} at ${gross}`);
      last = netAnnual;
    }
  }
});

test('check characters: GSTIN and the Swiss QR reference', () => {
  assert.equal(gstinCheck('27AAPFU0939F1Z'), 'V');
  assert.equal(mod10Recursive('21000000000313947143000901'), 7);
});

test('stamp duty rises with the price and never exceeds the top rate', async () => {
  for (const nation of ['england-ni', 'scotland', 'wales']) {
    let last = -1;
    for (let price = 50000; price <= 2000000; price += 50000) {
      const { tax } = await run('stamp-duty-calculator', { price, nation });
      assert.ok(tax >= last && tax <= price * 0.12, `${nation} ${price}`);
      last = tax;
    }
  }
});
