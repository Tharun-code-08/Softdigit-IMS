import { quoteLateFee } from './late-fee-rules';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const settings = { fixed: 100, annualPercent: 18, graceDays: 7 };

describe('quoteLateFee', () => {
  it('charges the fixed fee plus yearly interest for the days since the due date', () => {
    const q = quoteLateFee({ open: 10000, dueDate: d('2026-10-01'), lastChargedOn: null, today: d('2026-10-31'), settings });
    expect(q.eligible).toBe(true);
    expect(q.daysOverdue).toBe(30);
    expect(q.interestDays).toBe(30);
    // 100 + 10000 × 18% × 30/365 = 100 + 147.945… = 247.95
    expect(q.fee.toFixed(2)).toBe('247.95');
  });

  it('waits out the grace days, and needs something open and a due date', () => {
    expect(quoteLateFee({ open: 500, dueDate: d('2026-10-25'), lastChargedOn: null, today: d('2026-11-01'), settings }).reason).toBe('Within the 7 grace days');
    expect(quoteLateFee({ open: 500, dueDate: d('2026-11-05'), lastChargedOn: null, today: d('2026-11-01'), settings }).reason).toBe('Not overdue');
    expect(quoteLateFee({ open: 0, dueDate: d('2026-09-01'), lastChargedOn: null, today: d('2026-11-01'), settings }).reason).toBe('Nothing open');
    expect(quoteLateFee({ open: 500, dueDate: null, lastChargedOn: null, today: d('2026-11-01'), settings }).reason).toBe('No due date');
  });

  it('charges again only 30 days after the last charge, with interest from that charge', () => {
    const early = quoteLateFee({ open: 10000, dueDate: d('2026-09-01'), lastChargedOn: d('2026-10-15'), today: d('2026-11-01'), settings });
    expect(early.eligible).toBe(false);
    expect(early.reason).toBe('Charged on 2026-10-15; next from 2026-11-14');
    const again = quoteLateFee({ open: 10000, dueDate: d('2026-09-01'), lastChargedOn: d('2026-10-15'), today: d('2026-11-14'), settings });
    expect(again.eligible).toBe(true);
    expect(again.interestFrom?.toISOString().slice(0, 10)).toBe('2026-10-15');
    expect(again.interestDays).toBe(30);
  });

  it('charges nothing when no fee is set up', () => {
    const q = quoteLateFee({ open: 1000, dueDate: d('2026-09-01'), lastChargedOn: null, today: d('2026-11-01'), settings: { fixed: 0, annualPercent: 0, graceDays: 0 } });
    expect(q).toMatchObject({ eligible: false, reason: 'No late fee is set up' });
  });

  it('a fixed fee alone, or interest alone', () => {
    expect(quoteLateFee({ open: 1000, dueDate: d('2026-10-01'), lastChargedOn: null, today: d('2026-11-01'), settings: { fixed: 50, annualPercent: 0, graceDays: 0 } }).fee.toFixed(2)).toBe('50.00');
    // 3650 × 10% × 31/365 = 31.00
    expect(quoteLateFee({ open: 3650, dueDate: d('2026-10-01'), lastChargedOn: null, today: d('2026-11-01'), settings: { fixed: 0, annualPercent: 10, graceDays: 0 } }).fee.toFixed(2)).toBe('31.00');
  });
});
