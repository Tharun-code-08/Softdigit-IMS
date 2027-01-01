import { describe, expect, it } from 'vitest';
import { emailedWords, purchaseOrderActions } from './purchase-order-actions';

describe('steps on a purchase order', () => {
  it('confirms a draft only with both permissions', () => {
    expect(purchaseOrderActions('DRAFT', { create: true, approve: true }).confirm).toBe(true);
    expect(purchaseOrderActions('DRAFT', { create: false, approve: true }).confirm).toBe(false);
    expect(purchaseOrderActions('DRAFT', { create: true, approve: false }).confirm).toBe(false);
    expect(purchaseOrderActions('CONFIRMED', { create: true, approve: true }).confirm).toBe(false);
  });

  it('emails only a confirmed order', () => {
    const may = { create: true, approve: false };
    expect(purchaseOrderActions('CONFIRMED', may).email).toBe(true);
    expect(purchaseOrderActions('DRAFT', may).email).toBe(false);
    expect(purchaseOrderActions('CANCELLED', may).email).toBe(false);
  });

  it('says queued when it is', () => {
    expect(emailedWords({ sent: true, queued: false, to: 'a@b.in' })).toBe('Purchase order emailed to a@b.in');
    expect(emailedWords({ sent: false, queued: true })).toMatch(/queued/);
    expect(emailedWords(undefined)).toBe('Purchase order emailed');
  });
});
