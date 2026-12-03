import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { normaliseDimensions } from '../ledger/ledger-posting.service';
import { buildPnlByDimension, MAX_VALUE_COLUMNS } from '../reports/pnl-by-dimension';
import type { ChartAccount } from '../reports/statement-builders';
import { type DimensionMaster, journalDimensionError } from './dimension-rules';

const D = (n: number) => new Prisma.Decimal(n);
const PROJECT = '11111111-1111-4111-8111-111111111111';
const DEPT = '22222222-2222-4222-8222-222222222222';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const P2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OLD = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const project = (over: Partial<DimensionMaster> = {}): DimensionMaster => ({
  id: PROJECT,
  name: 'Project',
  requiredOnPnl: false,
  isActive: true,
  values: [
    { id: P1, code: 'P-1', name: 'Fit-out', isActive: true },
    { id: P2, code: 'P-2', name: 'Launch', isActive: true },
    { id: OLD, code: 'P-0', name: 'Old', isActive: false },
  ],
  ...over,
});

describe('a line\'s dimensions as the ledger reads them (slice 10.1a)', () => {
  it('keeps id pairs in lower case and drops blank values', () => {
    expect(normaliseDimensions({ [PROJECT.toUpperCase()]: P1, [DEPT]: '' }, 'Line 1')).toEqual({ [PROJECT]: P1 });
    expect(normaliseDimensions(undefined, 'Line 1')).toEqual({});
    expect(normaliseDimensions(null, 'Line 1')).toEqual({});
  });

  it('refuses anything but an object of ids, and more than five', () => {
    expect(() => normaliseDimensions([P1], 'Line 2')).toThrow(BadRequestException);
    expect(() => normaliseDimensions({ project: P1 }, 'Line 2')).toThrow('Line 2: each dimension and value must be an id');
    expect(() => normaliseDimensions({ [PROJECT]: 5 }, 'Line 2')).toThrow(BadRequestException);
    const six = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${i}1111111-1111-4111-8111-111111111111`, P1]));
    expect(() => normaliseDimensions(six, 'Line 2')).toThrow('Line 2: at most 5 dimensions');
  });
});

describe('journal dimension rules', () => {
  it('passes lines whose values are the dimension\'s own and in use', () => {
    expect(journalDimensionError([{ rootType: 'EXPENSE', dimensions: { [PROJECT]: P1 } }, { rootType: 'ASSET', dimensions: {} }], [project()])).toBeNull();
  });

  it('names a value of another dimension, an unknown dimension, and anything inactive', () => {
    expect(journalDimensionError([{ rootType: 'ASSET', dimensions: { [DEPT]: P1 } }], [project()])).toBe('Line 1: dimension not found in this company');
    expect(journalDimensionError([{ rootType: 'ASSET', dimensions: { [PROJECT]: DEPT } }], [project()])).toBe('Line 1: the value given for Project is not one of its values');
    expect(journalDimensionError([{ rootType: 'ASSET', dimensions: { [PROJECT]: OLD } }], [project()])).toBe('Line 1: Project "Old" is no longer in use; choose another');
    expect(journalDimensionError([{ rootType: 'ASSET', dimensions: { [PROJECT]: P1 } }], [project({ isActive: false })])).toBe('Line 1: Project is no longer in use; remove its value');
  });

  it('needs a value of a required dimension on income and expense lines only', () => {
    const dims = [project({ requiredOnPnl: true })];
    expect(journalDimensionError([{ rootType: 'ASSET', dimensions: {} }, { rootType: 'EXPENSE', dimensions: {} }], dims)).toBe('Line 2: choose a Project (needed on income and expense lines)');
    expect(journalDimensionError([{ rootType: 'INCOME', dimensions: {} }], dims)).toBe('Line 1: choose a Project (needed on income and expense lines)');
    expect(journalDimensionError([{ rootType: 'LIABILITY', dimensions: {} }], dims)).toBeNull();
    // Not for opening balances, nor once the dimension is inactive.
    expect(journalDimensionError([{ rootType: 'EXPENSE', dimensions: {} }], dims, false)).toBeNull();
    expect(journalDimensionError([{ rootType: 'EXPENSE', dimensions: {} }], [project({ requiredOnPnl: true, isActive: false })])).toBeNull();
  });
});

describe('profit and loss by dimension', () => {
  const acc = (id: string, parentId: string | null, rootType: string, isGroup = false): ChartAccount => ({ id, code: id, name: `A${id}`, parentId, rootType, accountType: null, isGroup, templateKey: null });
  const chart = [acc('4000', null, 'INCOME', true), acc('4100', '4000', 'INCOME'), acc('5000', null, 'EXPENSE', true), acc('5100', '5000', 'EXPENSE'), acc('5200', '5000', 'EXPENSE')];
  const values = [
    { id: P2, code: 'P-2', name: 'Launch' },
    { id: P1, code: 'P-1', name: 'Fit-out' },
    { id: OLD, code: 'P-0', name: 'Old' },
  ];

  it('has a column per value with amounts, by code, then no value, then the total', () => {
    const body = buildPnlByDimension(chart, 'Project', values, [
      { accountId: '4100', valueId: P1, debit: D(0), credit: D(1000) },
      { accountId: '5100', valueId: P1, debit: D(300), credit: D(0) },
      { accountId: '5100', valueId: P2, debit: D(200), credit: D(0) },
      { accountId: '5200', valueId: null, debit: D(50), credit: D(0) },
      // Posted and cancelled: nets to nothing, so no column.
      { accountId: '5200', valueId: OLD, debit: D(80), credit: D(80) },
    ])!;
    expect(body.columns.map((c) => [c.label, c.kind])).toEqual([
      ['P-1 Fit-out', 'VALUE'],
      ['P-2 Launch', 'VALUE'],
      ['No Project', 'NONE'],
      ['Total', 'TOTAL'],
    ]);
    expect(body.income.total).toEqual(['1000.00', '0.00', '0.00', '1000.00']);
    expect(body.expense.total).toEqual(['300.00', '200.00', '50.00', '550.00']);
    expect(body.netProfit).toEqual(['700.00', '-200.00', '-50.00', '450.00']);
    expect(body.expense.rows.find((r) => r.accountId === '5200')!.amounts).toEqual(['0.00', '0.00', '50.00', '50.00']);
  });

  it('gives up when more values have amounts than fit on a page', () => {
    const many = Array.from({ length: MAX_VALUE_COLUMNS + 1 }, (_, i) => ({ id: `v${i}`, code: `V${i}`, name: `Value ${i}` }));
    expect(buildPnlByDimension(chart, 'Project', many, many.map((v) => ({ accountId: '5100', valueId: v.id, debit: D(1), credit: D(0) })))).toBeNull();
  });
});
