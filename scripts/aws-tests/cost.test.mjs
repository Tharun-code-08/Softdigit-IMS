import assert from 'node:assert/strict';
import { test } from 'node:test';
import { budget, costOf, monthOf } from './cost.mjs';

const run = (minutes, hourly = 0.6) => ({ startedAt: '2026-12-30T10:00:00Z', endedAt: new Date(Date.UTC(2026, 11, 30, 10, minutes)).toISOString(), hourly });

test('a run costs its time, and at least a minute', () => {
  assert.equal(costOf(run(30)).toFixed(4), '0.3000');
  assert.equal(costOf(run(0)).toFixed(4), '0.0100');
});

test('a run whose end nobody saw counts as the longest possible one', () => {
  assert.equal(costOf({ startedAt: '2026-12-30T10:00:00Z', hourly: 0.89 }), 0.89);
});

test('a run is refused when it could pass the limit in the worst case', () => {
  const runs = Array.from({ length: 40 }, () => run(60, 0.55)); // 22 dollars
  assert.equal(budget({ runs, hourly: 0.89, limit: 25, fixed: 2 }).fits, true); // 24 + 0.89
  assert.equal(budget({ runs: [...runs, run(20, 0.55)], hourly: 0.89, limit: 25, fixed: 2 }).fits, false);
  assert.equal(budget({ runs: [], hourly: 0.89, limit: 0, fixed: 0 }).fits, false);
});

test('months are counted in UTC, as AWS does', () => assert.equal(monthOf(new Date('2027-01-01T03:00:00+05:30')), '2026-12'));
