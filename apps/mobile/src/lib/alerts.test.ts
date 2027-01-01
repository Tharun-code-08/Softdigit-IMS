import { describe, expect, it } from 'vitest';
import { alertRoute, alertRows, alertsShown, alertStatus, checkedText, type AlertEvent } from './alerts';
import { alertKeys } from './query-keys';

const alert = (id: string, more: Partial<AlertEvent> = {}): AlertEvent => ({ id, alertType: 'LOW_STOCK', severity: 'HIGH', title: 'Low stock: TV-1', message: '', isRead: false, triggeredAt: '2027-01-01T10:00:00Z', ...more });

describe('the alerts', () => {
  it('show what is unread first, and of that the newest', () => {
    const rows = [alert('old'), alert('read', { isRead: true, triggeredAt: '2027-01-02T10:00:00Z' }), alert('new', { triggeredAt: '2027-01-02T09:00:00Z' })];
    expect(alertRows(rows).map(({ id }) => id)).toEqual(['new', 'old', 'read']);
    // The answer itself stays as it came.
    expect(rows.map(({ id }) => id)).toEqual(['old', 'read', 'new']);
  });

  it('say of which shop they are, and that the server sends only the newest hundred', () => {
    const shops = [{ id: 's1', shopName: 'Main' }, { id: 's2', shopName: 'Town' }];
    expect([alertsShown(shops, 's2', 0), alertsShown(shops, 's2', 100), alertsShown(shops, '', 99), alertsShown(shops, '', 100)]).toEqual(['Town', 'Town, the newest 100', 'All shops', 'All shops, the newest 100']);
    expect(alertsShown(shops.slice(0, 1), '', 100)).toBeUndefined();
  });

  it('open what they are about only for somebody who may', () => {
    const product = { referenceType: 'PRODUCT', referenceId: 'p1' };
    const order = { referenceType: 'PURCHASE_ORDER', referenceId: 'o1' };
    const everything = { can: () => true, usable: () => true, sees: () => true };
    expect([alertRoute(product, everything), alertRoute(order, everything)]).toEqual(['/products/p1', '/purchase-orders/o1']);
    // A salesperson sees the reports, and no purchase orders.
    expect([alertRoute(order, { ...everything, sees: (link) => link !== 'purchase-orders' }), alertRoute(product, { ...everything, sees: () => false })]).toEqual([null, '/products/p1']);
    expect([alertRoute(product, { ...everything, can: () => false }), alertRoute(product, { ...everything, usable: () => false })]).toEqual([null, null]);
    // The phone has no page for these, and none without a record.
    expect([alertRoute({ referenceType: 'RFQ', referenceId: 'r1' }, everything), alertRoute({}, everything), alertRoute({ referenceType: 'PRODUCT', referenceId: null }, everything)]).toEqual([null, null, null]);
  });

  it('say how grave one is until it is read', () => {
    expect([alertStatus(alert('a')), alertStatus(alert('a', { severity: 'CRITICAL' })), alertStatus(alert('a', { isRead: true }))]).toEqual([
      { label: 'High', tone: 'warning' }, { label: 'Critical', tone: 'danger' }, { label: 'Read', tone: 'default' },
    ]);
  });

  it('say what a check came to', () => {
    expect([checkedText(0, false), checkedText(1, false), checkedText(3, false)]).toEqual(['Checks complete. No new alerts.', '1 new alert', '3 new alerts']);
    expect([checkedText(0, true), checkedText(3, true)]).toEqual(['Checks complete. No new alerts.', '3 new alerts in all your shops']);
  });

  it('of every shop keep the place that their copy on the phone has always had', () => {
    expect([alertKeys.list(''), alertKeys.list('s1')]).toEqual([['alerts', 'list'], ['alerts', 'list', 's1']]);
  });
});
