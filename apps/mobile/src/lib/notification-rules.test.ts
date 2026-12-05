import { describe, expect, it } from 'vitest';
import { countLabel, needsWorkspaceSwitch, phoneRouteFor, priorityLabel, priorityTone, pushTarget, toPreferences } from './notification-rules';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';

describe('Notifications inbox on the phone (mobile P13)', () => {
  it('opens the matching phone screen for the server’s path', () => {
    expect(phoneRouteFor(`/goods-receipts/${ID}`)).toBe(`/goods-receipts/${ID}`);
    expect(phoneRouteFor(`/purchase-orders/${ID}`)).toBe(`/purchase-orders/${ID}`);
    expect(phoneRouteFor(`/products/${ID}`)).toBe(`/products/${ID}`);
    expect(phoneRouteFor('/invoices')).toBe('/invoices');
    expect(phoneRouteFor(`/invoices/${ID}?tab=lines`)).toBe(`/invoices/${ID}`);
  });

  it('opens an approval’s own page (P14)', () => {
    expect(phoneRouteFor(`/approvals/${ID}`)).toBe(`/approvals/${ID}`);
    expect(phoneRouteFor('/approvals')).toBe('/approvals');
  });

  it('opens the support chat for a "SoftDigit support replied" notification (release 9 follow-up)', () => {
    expect(phoneRouteFor('/support')).toBe('/support');
    expect(phoneRouteFor(`/support/${ID}`)).toBe('/support');
  });

  it('stays on the inbox for paths the phone does not have, or that look wrong', () => {
    expect(phoneRouteFor('/accounting/fiscal-years')).toBeNull();
    expect(phoneRouteFor(`/rfqs/${ID}`)).toBeNull();
    expect(phoneRouteFor('/goods-receipts/../settings')).toBeNull();
    expect(phoneRouteFor('/goods-receipts/a b')).toBeNull();
    expect(phoneRouteFor('https://evil.example/goods-receipts/1')).toBeNull();
    expect(phoneRouteFor('')).toBeNull();
    expect(phoneRouteFor(null)).toBeNull();
  });

  it('reads a tapped push: which notification, which workspace, where to go', () => {
    expect(pushTarget({ notificationId: ID, companyId: 'co-1', deepLink: `/goods-receipts/${ID}` })).toEqual({ notificationId: ID, companyId: 'co-1', route: `/goods-receipts/${ID}` });
    expect(pushTarget({ notificationId: 'not valid!', deepLink: 42 })).toEqual({ notificationId: null, companyId: null, route: null });
    expect(pushTarget(undefined)).toEqual({ notificationId: null, companyId: null, route: null });
  });

  it('switches workspace only for a push from another one', () => {
    const t = pushTarget({ notificationId: ID, companyId: 'co-2' });
    expect(needsWorkspaceSwitch(t, 'co-1')).toBe(true);
    expect(needsWorkspaceSwitch(t, 'co-2')).toBe(false);
    expect(needsWorkspaceSwitch(pushTarget({ notificationId: ID }), 'co-1')).toBe(false);
  });

  it('labels priority in plain words', () => {
    expect(priorityTone('CRITICAL')).toBe('danger');
    expect(priorityLabel('CRITICAL')).toBe('Urgent');
    expect(priorityLabel('HIGH')).toBe('Important');
    expect(priorityLabel('NORMAL')).toBeNull();
  });

  it('caps the badge at 99+', () => {
    expect(countLabel(0)).toBe('');
    expect(countLabel(7)).toBe('7');
    expect(countLabel(140)).toBe('99+');
  });

  it('keeps only the server’s switches, on unless turned off', () => {
    const prefs = toPreferences({ pushEnabled: false, lowStockAlert: false, emailEnabled: true, id: 'x' });
    expect(prefs.pushEnabled).toBe(false);
    expect(prefs.lowStockAlert).toBe(false);
    expect(prefs.grCreated).toBe(true);
    expect(Object.keys(prefs)).not.toContain('emailEnabled');
  });
});
