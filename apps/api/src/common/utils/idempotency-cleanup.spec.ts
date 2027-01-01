import { purgeExpiredKeys } from './idempotency-cleanup';

describe('clean-up of idempotency keys', () => {
  it('deletes ended keys and old request keys, and never a marker without a request scope', async () => {
    const deleteMany = jest.fn().mockResolvedValueOnce({ count: 3 }).mockResolvedValueOnce({ count: 2 });
    const now = new Date('2027-04-01T00:00:00Z');
    await expect(purgeExpiredKeys({ idempotencyKey: { deleteMany } } as never, now)).resolves.toEqual({ deleted: 5 });
    expect(deleteMany.mock.calls[0][0]).toEqual({ where: { expiresAt: { lt: now } } });
    const undated = deleteMany.mock.calls[1][0].where;
    expect(undated.expiresAt).toBeNull();
    expect(undated.createdAt).toEqual({ lt: new Date('2027-01-01T00:00:00Z') });
    // Webhooks and billing mail are counted with scopes of their own, which are not in the list.
    const scopes = JSON.stringify(undated.OR);
    expect(scopes).not.toContain('razorpay');
    expect(scopes).not.toContain('billing-mail');
  });

  it('leaves the keys of imported orders and payments, also those stored before without an end date', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    await purgeExpiredKeys({ idempotencyKey: { deleteMany } } as never);
    const kept: string[] = deleteMany.mock.calls[1][0].where.NOT.OR.map((c: { key: { contains: string } }) => c.key.contains);
    for (const key of [
      'company:c1:so:create:shopify-order:gid://shopify/Order/1001',
      'company:c1:so:create:woocommerce-order:conn-1:1001',
      'payment:create:company:c1:razorpay-payment:pay_A1',
    ]) {
      expect(kept.some((mark) => key.includes(mark))).toBe(true);
    }
    expect(kept.some((mark) => 'company:c1:so:create:5f0c1b7a'.includes(mark))).toBe(false);
  });
});
