import { describe, expect, it } from 'vitest';
import { alertRows, alertStatus, checkedText, type AlertEvent } from './alerts';

const alert = (id: string, more: Partial<AlertEvent> = {}): AlertEvent => ({ id, alertType: 'LOW_STOCK', severity: 'HIGH', title: 'Low stock: TV-1', message: '', isRead: false, triggeredAt: '2027-01-01T10:00:00Z', ...more });

describe('the alerts', () => {
  it('show what is unread first, and of that the newest', () => {
    const rows = [alert('old'), alert('read', { isRead: true, triggeredAt: '2027-01-02T10:00:00Z' }), alert('new', { triggeredAt: '2027-01-02T09:00:00Z' })];
    expect(alertRows(rows, '').map(({ id }) => id)).toEqual(['new', 'old', 'read']);
  });

  it('of one shop leave out the other shops, and keep what is about the company', () => {
    const rows = [alert('a', { shopId: 's1' }), alert('b', { shopId: 's2' }), alert('c', { shopId: null })];
    expect(alertRows(rows, 's1').map(({ id }) => id)).toEqual(['a', 'c']);
    expect(alertRows(rows, '')).toHaveLength(3);
  });

  it('say how grave one is until it is read', () => {
    expect([alertStatus(alert('a')), alertStatus(alert('a', { severity: 'CRITICAL' })), alertStatus(alert('a', { isRead: true }))]).toEqual([
      { label: 'High', tone: 'warning' }, { label: 'Critical', tone: 'danger' }, { label: 'Read', tone: 'default' },
    ]);
  });

  it('say what a check came to', () => {
    expect([checkedText(0), checkedText(1), checkedText(3)]).toEqual(['Checks complete. No new alerts.', '1 new alert', '3 new alerts']);
  });
});
