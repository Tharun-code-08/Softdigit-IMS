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
