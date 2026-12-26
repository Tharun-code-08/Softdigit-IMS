import { PlatformRevenueService } from './platform-revenue.service';

const refund = { companyId: 'c1', companyName: 'Acme', paymentId: 'p1', refundId: 'rfnd_1', isClosed: false, recordedPaise: null, refundedPaise: 1_000_000, totalPaise: 3_540_000 };

/** What the notice about a refund is sent with. */
async function notice(over: Partial<Parameters<PlatformRevenueService['onPaymentRefunded']>[0]> = {}) {
  const dispatch = jest.fn();
  await new PlatformRevenueService({} as never, { dispatch } as never, {} as never, {} as never).onPaymentRefunded({ ...refund, ...over });
  const sent = dispatch.mock.calls[0][0] as { message: string; notificationKey: string; referenceId: string; emailDedupe: { entityId: string } };
  return { ...sent, message: sent.message.replace(/\u00a0/g, ' ') };
}

describe('The notice about a refund', () => {
  it('says that the plan is unchanged after a part', async () => {
    expect((await notice()).message).toBe('Acme: ₹10,000.00 of ₹35,400.00 was refunded. Their plan is unchanged; end it and issue the credit note if this was a cancellation.');
  });

  it('says that the workspace was closed when everything is refunded', async () => {
    expect((await notice({ isClosed: true })).message).toBe('Acme: ₹10,000.00 of ₹35,400.00 was refunded. Everything is refunded, so the workspace was closed.');
  });

  it('names another amount that was recorded by hand', async () => {
    expect((await notice({ recordedPaise: 900_000 })).message).toContain('was refunded. ₹9,000.00 was recorded by hand for this refund; the amount of Razorpay counts. Their plan is unchanged');
  });

  it('is sent once for each refund, not for each payment, on the page and by mail', async () => {
    const [one, two] = [await notice(), await notice({ refundId: 'rfnd_2' })];
    expect([one.notificationKey, two.notificationKey]).toEqual(['payment_refunded:rfnd_1', 'payment_refunded:rfnd_2']);
    expect([one.emailDedupe.entityId, two.emailDedupe.entityId]).toEqual(['rfnd_1', 'rfnd_2']);
    expect([one.referenceId, two.referenceId]).toEqual(['p1', 'p1']);
  });

  it('goes by the payment when the refund has no id', async () => {
    expect((await notice({ refundId: null })).notificationKey).toBe('payment_refunded:p1');
  });
});
