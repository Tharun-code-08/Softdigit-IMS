import { describe, expect, it } from 'vitest';
import { daysLeft, deadStockAdvice, deadStockSums, lastDays, monthTrend, profitAdvice, profitSums, reorderSums, severityOf, shopsShown, toDeadStockRow, toMovementRow, toProfitRow, toReorderRow, urgencyOf } from './stock-reports';

const product = { productId: 'p1', productCode: 'TV-1', name: 'Televisions', category: 'Electronics' };

describe('the reports on stock and sales', () => {
  it('look back from the day it is in the company', () => {
    expect(lastDays('2027-01-02')).toEqual({ from: '2026-10-04', to: '2027-01-02' });
    expect(lastDays('2027-03-01', 1)).toEqual({ from: '2027-02-28', to: '2027-03-01' });
  });

  it('say which shops they are of, when there are several', () => {
    const shops = [{ id: 's1', shopName: 'Main shop' }, { id: 's2', shopName: 'Town shop' }];
    expect([shopsShown(shops, ''), shopsShown(shops, 's2'), shopsShown(shops.slice(0, 1), 's1')]).toEqual(['All shops', 'Town shop', undefined]);
  });

  it('read a product that does not sell', () => {
    const row = toDeadStockRow({ ...product, supplier: 'Rao', currentStock: '4', unitCost: 10, stockValue: '40.5', daysUnsold: 200, severity: 'CRITICAL', recommendation: 'STOP_REORDER' });
    expect(row).toEqual({ ...product, at: 0, supplier: 'Rao', currentStock: 4, stockValue: 40.5, daysUnsold: 200, severity: 'CRITICAL', recommendation: 'STOP_REORDER' });
    expect(deadStockSums({ totalDeadItems: 3, totalDeadQty: 12, totalDeadValue: 900, theme: 'Medium' })).toEqual({ items: 3, quantity: 12, value: 900 });
    expect(severityOf(row.severity)).toEqual({ label: 'Critical', tone: 'danger' });
    expect(deadStockAdvice(row.recommendation)).toBe('Stop ordering');
  });

  it('read what to reorder, and say when nothing of it was sold', () => {
    const row = toReorderRow({ ...product, currentStock: 2, minStockLevel: 5, avgSalesPerDay: 0.33, daysRemaining: 6, suggestedOrderQty: 9, urgency: 'HIGH' });
    expect(row).toMatchObject({ currentStock: 2, minStockLevel: 5, avgSalesPerDay: 0.33, suggestedOrderQty: 9 });
    expect(urgencyOf(row.urgency).label).toBe('Order today');
    expect([daysLeft(row.daysRemaining), daysLeft(1), daysLeft(999)]).toEqual(['6 days left', '1 day left', 'no sales']);
    expect(reorderSums({ urgent: { count: 2 }, warning: { count: 1 }, normal: { count: 40 } })).toEqual({ urgent: 2, warning: 1, healthy: 40 });
  });

  it('read the profit of a product, from an older server too', () => {
    expect(toProfitRow({ ...product, unitsSold: 3, revenue: 300, cogs: 200, profit: 100, marginPercentage: 33, recommendation: 'PROMOTE' })).toMatchObject({ unitsSold: 3, cogs: 200, margin: 33 });
    expect(toProfitRow({ ...product, margin: 12 }).margin).toBe(12);
    expect(profitAdvice('PROMOTE')).toEqual({ label: 'Promote', tone: 'success' });
    expect(profitSums({ totalRevenue: '300', totalCogs: '200', totalProfit: '100', avgMargin: 33, lossMakingProducts: 1 })).toEqual({ revenue: 300, cogs: 200, profit: 100, margin: 33, lossMaking: 1 });
  });

  it('read what moves fast', () => {
    expect(toMovementRow({ product_code: 'TV-1', description: 'Televisions', total_issued_qty: '30', velocity: '0.333', is_top_velocity_decile: true })).toEqual({ productId: '', productCode: 'TV-1', name: 'Televisions', issued: 30, perDay: 0.333, isFast: true });
    // An older server does not say which product it is, and then its row opens nothing.
    expect(toMovementRow({ product_id: 'p1' }).productId).toBe('p1');
  });

  it('say how this month stands to the last one', () => {
    expect([monthTrend([5, 10, 15]), monthTrend([10, 5]), monthTrend([0, 3]), monthTrend([0, 0]), monthTrend([4]), monthTrend([])]).toEqual(['+50% vs last month', '-50% vs last month', 'New this month', 'None this month', 'New this month', 'None this month']);
  });

  it('say a word that this app does not know yet in plain letters', () => {
    expect([severityOf('VERY_HIGH').label, deadStockAdvice('SELL_ONLINE'), urgencyOf('').label]).toEqual(['Very high', 'Sell online', 'Unknown']);
  });
});
