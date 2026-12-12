import { dailySummaryText, lowStockText, overdueText } from './notification-messages';

const busy = { name: 'Tharun Adhithya', company: 'Test Co', day: 'Fri, 11 Dec', orders: 4, revenue: '5,000', lowStock: 2, overdue: 1 };

describe('scheduled message wording', () => {
  it('keeps the figures, and reads differently on different days but the same on a retry', () => {
    const days = Array.from({ length: 12 }, (_, i) => dailySummaryText(busy, `2026-12-${i + 1}:u1`));
    expect(new Set(days).size).toBeGreaterThan(1);
    expect(dailySummaryText(busy, '2026-12-1:u1')).toBe(days[0]);
    for (const text of days) {
      expect(text).toContain('Tharun');
      expect(text).not.toContain('Adhithya');
      expect(text).toContain('4 new sales orders worth *₹5,000*');
      expect(text).toContain('2 items are running low');
      expect(text).toContain('1 invoice is overdue');
    }
  });

  it('says a quiet day is quiet, and nothing needs doing when nothing does', () => {
    const text = dailySummaryText({ ...busy, orders: 0, revenue: '0', lowStock: 0, overdue: 0 }, 'x');
    expect(text).toMatch(/no new sales orders/i);
    expect(text).toContain('look fine');
    expect(text).not.toContain('₹0');
  });

  it('writes the stock and payment reminders', () => {
    expect(lowStockText({ name: 'Tharun', company: 'Test Co', items: ['• Bulb: 1 (min 5)'], more: 3 }, 's')).toContain('…and 3 more.');
    expect(overdueText({ name: 'Tharun', company: 'Test Co', customers: 1, total: '1,500', oldestDays: 12 }, 's')).toContain('1 customer owes Test Co *₹1,500*');
  });
});
