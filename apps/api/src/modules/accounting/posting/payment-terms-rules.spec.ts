import { Prisma } from '@prisma/client';
import { buildSchedule, checkTermsItems, DEFAULT_TERMS, finalDueDate, scheduleWithPaid } from './payment-terms-rules';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);

describe('payment terms rules', () => {
  it('accepts portions adding up to 100% and refuses anything else', () => {
    expect(() => checkTermsItems([{ portionPercent: 60, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 0 }, { portionPercent: 40, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 30 }])).not.toThrow();
    expect(() => checkTermsItems([{ portionPercent: 60, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 0 }])).toThrow(/add up to 60.00%/);
    expect(() => checkTermsItems([])).toThrow(/at least one line/);
    expect(() => checkTermsItems([{ portionPercent: 100, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: -1 }])).toThrow(/credit days/);
    for (const terms of DEFAULT_TERMS) expect(() => checkTermsItems(terms.items)).not.toThrow();
  });

  it('schedules each portion by its credit days, from the document date or the month end', () => {
    const rows = buildSchedule(
      [
        { portionPercent: 50, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 0, description: 'Advance' },
        { portionPercent: 50, dueBasis: 'DAYS_AFTER_MONTH_END', creditDays: 30 },
      ],
      d('2026-11-15'),
      1000,
    );
    expect(rows.map((r) => [r.lineNo, iso(r.dueDate), r.amount.toFixed(2), r.description])).toEqual([
      [1, '2026-11-15', '500.00', 'Advance'],
      [2, '2026-12-30', '500.00', null],
    ]);
    expect(iso(finalDueDate(rows)!)).toBe('2026-12-30');
  });

  it('puts the rounding difference on the last instalment so the total is exact', () => {
    const third = { portionPercent: new Prisma.Decimal('33.3333'), dueBasis: 'DAYS_AFTER_DOCUMENT' as const, creditDays: 0 };
    const rows = buildSchedule([third, third, { ...third, portionPercent: new Prisma.Decimal('33.3334') }], d('2026-01-31'), 100);
    expect(rows.map((r) => r.amount.toFixed(2))).toEqual(['33.33', '33.33', '33.34']);
  });

  it('pays the earliest instalments first', () => {
    const rows = [
      { dueDate: d('2026-12-30'), amount: new Prisma.Decimal(500) },
      { dueDate: d('2026-11-15'), amount: new Prisma.Decimal(500) },
    ];
    expect(scheduleWithPaid(rows, 600).map((r) => [iso(r.dueDate), r.paid.toFixed(2), r.outstanding.toFixed(2)])).toEqual([
      ['2026-11-15', '500.00', '0.00'],
      ['2026-12-30', '100.00', '400.00'],
    ]);
  });
});
