import { NOTIFICATION_RULES } from './notification-rules';

describe('notification rules: approval titles', () => {
  const payload = { approvalType: 'GOODS_RECEIPT', documentNumber: 'GR-00007', approvalId: '6f1d3c3e-9b0e-4c55-9c1e-2b3f4a5b6c7d' };

  it('names the kind of request in plain words, not its code', () => {
    expect(NOTIFICATION_RULES['approval.requested'].build(payload).title).toBe('Approval needed: goods receipt');
    expect(NOTIFICATION_RULES['approval.approved'].build(payload).title).toBe('Approved: goods receipt');
    expect(NOTIFICATION_RULES['approval.rejected'].build({ ...payload, rejectionReason: 'Wrong qty' }).title).toBe('Rejected: goods receipt');
  });

  it('says what an automation asks', () => {
    const asked = NOTIFICATION_RULES['approval.requested'].build({ ...payload, approvalType: 'CRM_AUTOMATION', documentNumber: 'Anand Mahal', description: 'Big leads: May we offer 5% off?' });
    expect(asked).toMatchObject({ title: 'Approval needed: automation', message: 'Anand Mahal. Big leads: May we offer 5% off?' });
    expect(NOTIFICATION_RULES['approval.approved'].build({ ...payload, approvalType: 'CRM_AUTOMATION' }).title).toBe('Approved: automation');
    expect(NOTIFICATION_RULES['approval.rejected'].build({ ...payload, approvalType: 'CRM_AUTOMATION' }).title).toBe('Rejected: automation');
  });

  it('falls back to "request" without a type', () => {
    expect(NOTIFICATION_RULES['approval.approved'].build({}).title).toBe('Approved: request');
  });
});

describe('notification rules: lot notices', () => {
  const lot = { lotId: '11111111-1111-4111-8111-111111111111', lotNumber: 'L-7', productName: 'Coconut oil', daysLeft: 3 };
  const productId = '22222222-2222-4222-8222-222222222222';
  const RULES = ['inventory-lot.expiring', 'inventory-lot.expiring-critical', 'inventory-lot.expired'];

  it('refer to the product, so a tap can open it', () => {
    for (const event of RULES) {
      const built = NOTIFICATION_RULES[event].build({ ...lot, productId });
      expect(built).toMatchObject({ referenceType: 'product', referenceId: productId });
      expect(built.message).toContain('Coconut oil');
      expect(built.deepLink).toBeUndefined();
    }
  });

  it('refer to nothing when an event was queued without the product', () => {
    for (const event of RULES) {
      const built = NOTIFICATION_RULES[event].build(lot);
      expect(built.referenceType).toBeUndefined();
      expect(built.referenceId).toBeUndefined();
    }
    expect(NOTIFICATION_RULES['inventory-lot.expired'].build({ lotId: lot.lotId }).message).toBe('An inventory lot has expired and was auto-blocked.');
  });
});

describe('notification rules: low stock', () => {
  const RULE = NOTIFICATION_RULES['stock.fell-below-minimum'];
  const productId = '22222222-2222-4222-8222-222222222222';
  const shopId = '33333333-3333-4333-8333-333333333333';
  const rice = {
    productId, productName: 'Basmati rice 5 kg', shopId, shopName: 'Main shop', critical: false, currentStock: 8, minStock: 10, uom: 'BAG',
    document: { type: 'STOCKTAKE', number: 'SC-12' }, together: 1, isFirst: true,
  };

  it('says how much is left where, and opens the product', () => {
    expect(RULE.build(rice)).toEqual({
      alertType: 'LOW_STOCK', priority: 'HIGH', title: 'Low stock', message: 'Basmati rice 5 kg: 8 BAG left in Main shop, minimum 10.',
      referenceType: 'product', referenceId: productId, deepLink: `/products/${productId}`,
    });
    expect(RULE.build({ ...rice, currentStock: 0.25, uom: 'KG' }).message).toBe('Basmati rice 5 kg: 0.25 KG left in Main shop, minimum 10.');
  });

  it('says when nothing is left', () => {
    expect(RULE.build({ ...rice, critical: true, currentStock: 0 })).toMatchObject({ alertType: 'CRITICAL_STOCK', priority: 'CRITICAL', title: 'Out of stock', message: 'Basmati rice 5 kg is out of stock in Main shop.' });
  });

  it('tells up to three products of a document one by one, and more in one notice that opens the list of the shop', () => {
    for (const isFirst of [true, false]) {
      expect(RULE.skip!({ ...rice, together: 3, isFirst })).toBe(false);
      expect(RULE.build({ ...rice, together: 3, isFirst }).deepLink).toBe(`/products/${productId}`);
    }
    expect([true, false].map((isFirst) => RULE.skip!({ ...rice, together: 4, isFirst }))).toEqual([false, true]);
    expect(RULE.build({ ...rice, critical: true, together: 12 })).toEqual({
      alertType: 'LOW_STOCK', priority: 'HIGH', title: 'Low stock', message: 'Basmati rice 5 kg and 11 more products are at or below their minimum in Main shop (SC-12).',
      // An app that does not know the list opens the product.
      referenceType: 'product', referenceId: productId, deepLink: `/reports?tab=low-stock&shopId=${shopId}`,
    });
  });

  it('tells an event with only the fields that every one of them has', () => {
    const bare = { productId, productName: 'Salt', shopId, critical: false, currentStock: 3 };
    expect(RULE.skip!(bare)).toBe(false);
    expect(RULE.build(bare).message).toBe('Salt: 3 left.');
  });
});
