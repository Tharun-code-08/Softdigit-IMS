import { NOTIFICATION_RULES } from './notification-rules';

describe('notification rules: approval titles', () => {
  const payload = { approvalType: 'GOODS_RECEIPT', documentNumber: 'GR-00007', approvalId: '6f1d3c3e-9b0e-4c55-9c1e-2b3f4a5b6c7d' };

  it('names the kind of request in plain words, not its code', () => {
    expect(NOTIFICATION_RULES['approval.requested'].build(payload).title).toBe('Approval needed: goods receipt');
    expect(NOTIFICATION_RULES['approval.approved'].build(payload).title).toBe('Approved: goods receipt');
    expect(NOTIFICATION_RULES['approval.rejected'].build({ ...payload, rejectionReason: 'Wrong qty' }).title).toBe('Rejected: goods receipt');
  });

  it('falls back to "request" without a type', () => {
    expect(NOTIFICATION_RULES['approval.approved'].build({}).title).toBe('Approved: request');
  });
});
