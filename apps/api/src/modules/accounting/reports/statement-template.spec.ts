import { Prisma } from '@prisma/client';
import { evaluate, formulaRefs, parseFormula, rowAccounts, rowsProblem, runTemplate, type TemplateRow } from './statement-template';
import type { ChartAccount } from './statement-builders';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const calc = (text: string, values: Record<string, number | null> = {}) => {
  const v = evaluate(parseFormula(text), (code) => (values[code] === null || values[code] === undefined ? null : D(values[code]!)));
  return v === null ? null : v.toFixed(4);
};
const acc = (id: string, parentId: string | null, extra: Partial<ChartAccount> = {}): ChartAccount => ({ id, code: id, name: id, parentId, rootType: 'INCOME', accountType: null, isGroup: false, templateKey: null, ...extra });

describe('statement templates', () => {
  it('parses and works out formulas with the usual precedence', () => {
    expect(calc('1 + 2 * 3')).toBe('7.0000');
    expect(calc('(1 + 2) * 3')).toBe('9.0000');
    expect(calc('-2 - -3')).toBe('1.0000');
    expect(calc('REV - COGS', { REV: 1000, COGS: 600 })).toBe('400.0000');
    // Lower case codes, × ÷ and the minus sign are all read.
    expect(calc('gp ÷ rev × 100', { GP: 400, REV: 1000 })).toBe('40.0000');
    expect(calc('A − B', { A: 5, B: 2 })).toBe('3.0000');
    expect(calc('10 / 4')).toBe('2.5000');
  });

  it('has no value on division by nil, or when a row it uses has none', () => {
    expect(calc('GP / REV * 100', { GP: 10, REV: 0 })).toBeNull();
    expect(calc('A + 1', { A: null })).toBeNull();
  });

  it('refuses what is not a formula, with where', () => {
    expect(() => parseFormula('')).toThrow('The formula is empty');
    expect(() => parseFormula('REV +')).toThrow('The formula ends too soon');
    expect(() => parseFormula('(REV + 1')).toThrow('A bracket is not closed');
    expect(() => parseFormula('REV COGS')).toThrow('“COGS” is out of place (at 5)');
    expect(() => parseFormula('REV; DROP')).toThrow('“;” is not allowed (at 4)');
    expect(() => parseFormula('process.exit()')).toThrow('“.” is not allowed (at 8)');
    expect([...formulaRefs(parseFormula('(a + b) / a * 100'))]).toEqual(['A', 'B']);
  });

  it('checks a template’s rows: labels, codes, something to add up, formulas, circles', () => {
    const ok: TemplateRow[] = [
      { kind: 'HEADING', label: 'Trading' },
      { kind: 'ACCOUNTS', label: 'Sales', code: 'REV', accountIds: ['s'], creditPositive: true },
      { kind: 'ACCOUNTS', label: 'Cost', code: 'COGS', accountTypes: ['COST_OF_GOODS_SOLD'] },
      { kind: 'FORMULA', label: 'Gross profit', code: 'GP', formula: 'REV - COGS' },
      { kind: 'FORMULA', label: 'Margin', formula: 'GP / REV * 100' },
    ];
    expect(rowsProblem(ok)).toBeNull();
    expect(rowsProblem([])).toBe('Add at least one row');
    expect(rowsProblem([{ kind: 'HEADING', label: ' ' }])).toBe('Row 1: give it a label');
    expect(rowsProblem([{ ...ok[1], code: 'rev' }])).toMatch(/a code is a capital letter/);
    expect(rowsProblem([ok[1], { ...ok[2], code: 'REV' }])).toBe("Row 2 (Cost): the code REV is row 1's already");
    expect(rowsProblem([{ kind: 'ACCOUNTS', label: 'Empty', code: 'E' }])).toMatch(/choose the accounts, groups or account types/);
    expect(rowsProblem([{ kind: 'FORMULA', label: 'Blank', formula: '' }])).toMatch(/give its formula/);
    expect(rowsProblem([...ok, { kind: 'FORMULA', label: 'Typo', formula: 'GP - TAX' }])).toBe('Row 6 (Typo): no row has the code TAX');
    expect(rowsProblem([...ok, { kind: 'FORMULA', label: 'Bad', formula: 'GP +' }])).toBe('Row 6 (Bad): The formula ends too soon');
    expect(
      rowsProblem([
        { kind: 'FORMULA', label: 'A', code: 'A', formula: 'B + 1' },
        { kind: 'FORMULA', label: 'B', code: 'B', formula: 'C * 2' },
        { kind: 'FORMULA', label: 'C', code: 'C', formula: 'A' },
      ]),
    ).toBe('The formulas go round in a circle: A → B → C → A');
  });

  it('adds up chosen accounts, everything under chosen groups, and every account of chosen types', () => {
    const chart = [acc('g', null, { isGroup: true }), acc('g1', 'g'), acc('sub', 'g', { isGroup: true }), acc('g2', 'sub'), acc('x', null), acc('t1', null, { accountType: 'BANK' }), acc('tg', null, { isGroup: true, accountType: 'BANK' })];
    expect([...rowAccounts({ accountIds: ['g'] }, chart)].sort()).toEqual(['g1', 'g2']);
    expect([...rowAccounts({ accountIds: ['x', 'g2', 'missing'] }, chart)].sort()).toEqual(['g2', 'x']);
    expect([...rowAccounts({ accountTypes: ['BANK'] }, chart)]).toEqual(['t1']);
  });

  it('runs a template over columns: accounts rows signed as asked, formulas in the order they depend on each other', () => {
    const chart = [acc('sales', null), acc('cogs', null, { rootType: 'EXPENSE', accountType: 'COST_OF_GOODS_SOLD' }), acc('rent', null, { rootType: 'EXPENSE' })];
    const amounts: Record<string, number[]> = { sales: [-1000, -2000], cogs: [600, 1500], rent: [100, 600] };
    const rows: TemplateRow[] = [
      // A formula above the rows it uses still comes out right.
      { kind: 'FORMULA', label: 'Net profit', code: 'NP', formula: 'GP - RENT' },
      { kind: 'HEADING', label: 'Detail' },
      { kind: 'ACCOUNTS', label: 'Sales', code: 'REV', accountIds: ['sales'], creditPositive: true },
      { kind: 'ACCOUNTS', label: 'Cost of goods', code: 'COGS', accountTypes: ['COST_OF_GOODS_SOLD'] },
      { kind: 'FORMULA', label: 'Gross profit', code: 'GP', formula: 'REV - COGS' },
      { kind: 'ACCOUNTS', label: 'Rent', code: 'RENT', accountIds: ['rent'] },
      { kind: 'FORMULA', label: 'Net margin %', formula: 'NP / REV * 100' },
    ];
    const values = runTemplate(rows, chart, 2, (id, c) => D(amounts[id]?.[c] ?? 0));
    const shown = values.map((v) => v.map((x) => (x === null ? null : x.toFixed(2))));
    expect(shown).toEqual([
      ['300.00', '-100.00'],
      [null, null],
      ['1000.00', '2000.00'],
      ['600.00', '1500.00'],
      ['400.00', '500.00'],
      ['100.00', '600.00'],
      ['30.00', '-5.00'],
    ]);
  });
});
