import { fitForModel, MODEL_RESULT_BUDGET } from './fit-for-model';

describe('fitForModel', () => {
  it('leaves a small result as it is, with its numbers', () => {
    expect(fitForModel({ total: 5, rows: [{ a: 1 }] })).toEqual({ total: 5, rows: [{ a: 1 }] });
  });

  it('wraps a bare list with its count, and cuts a long one on a whole row', () => {
    const list = Array.from({ length: 500 }, (_, i) => ({ name: `Product ${i}`, qty: i }));
    const out = fitForModel(list) as { total: number; shown: number; omitted: number; rows: unknown[]; note: string };
    expect(out.total).toBe(500);
    expect(out.shown).toBe(out.rows.length);
    expect(out.omitted).toBe(500 - out.shown);
    expect(out.note).toContain(`first ${out.shown} of 500`);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(MODEL_RESULT_BUDGET);
  });

  it('a short bare list says nothing was left out', () => {
    expect(fitForModel([{ a: 1 }, { a: 2 }])).toEqual({ total: 2, shown: 2, rows: [{ a: 1 }, { a: 2 }] });
  });

  it('shares the room between several lists and flags each one that was cut', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, label: `row ${i} with some words` }));
    const out = fitForModel({ totals: { net: 10 }, byRate: many(400), byHsn: many(400) }) as Record<string, unknown>;
    expect(out.totals).toEqual({ net: 10 });
    expect(out.byRateTotal).toBe(400);
    expect(out.byHsnTotal).toBe(400);
    expect(String(out.note)).toContain('byRate');
    expect(String(out.note)).toContain('byHsn');
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(MODEL_RESULT_BUDGET + 200);
  });

  it('turns bigint and dates into plain values and null into null', () => {
    expect(fitForModel({ n: 5n, at: new Date('2026-12-01T00:00:00Z') })).toEqual({ n: 5, at: '2026-12-01T00:00:00.000Z' });
    expect(fitForModel(null)).toBeNull();
  });

  it('still returns the first row when one row alone is bigger than the budget', () => {
    const out = fitForModel([{ text: 'x'.repeat(9000) }], 1000) as { rows: unknown[]; shown: number };
    expect(out.shown).toBe(1);
  });
});
