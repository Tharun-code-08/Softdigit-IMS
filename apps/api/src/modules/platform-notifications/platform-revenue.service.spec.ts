import { PlatformRevenueService } from './platform-revenue.service';

const refund = { companyId: 'c1', companyName: 'Acme', paymentId: 'p1', refundId: 'rfnd_1', refundedPaise: 1_000_000, totalPaise: 3_540_000, recordedPaise: null, isWhole: false, isClosed: false, wrongPayment: null, hasCreditNotes: false };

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
    expect((await notice({ isWhole: true, isClosed: true })).message).toBe('Acme: ₹10,000.00 of ₹35,400.00 was refunded. Everything is refunded, so the workspace was closed.');
  });

  it('names another amount that was recorded by hand', async () => {
    expect((await notice({ recordedPaise: 900_000 })).message).toContain('was refunded. ₹9,000.00 was recorded by hand for this refund; the amount of Razorpay counts. Their plan is unchanged');
  });

  it('says when a workspace was closed although not everything is refunded', async () => {
    expect((await notice({ recordedPaise: 2_000_000, isClosed: true })).message).toBe(
      'Acme: ₹10,000.00 of ₹35,400.00 was refunded. ₹20,000.00 was recorded by hand for this refund; the amount of Razorpay counts. Not everything is refunded, but the workspace was closed. Check it and open it again.',
    );
  });

  it('names the other payment on which the refund was recorded by hand', async () => {
    const wrongPayment = { companyName: 'Other', recordedPaise: 900_000, isClosed: false };
    const taken = '₹9,000.00 was recorded by hand for this refund on another payment, of Other, and was taken off there.';
    expect((await notice({ wrongPayment })).message).toBe(`Acme: ₹10,000.00 of ₹35,400.00 was refunded. Their plan is unchanged; end it and issue the credit note if this was a cancellation. ${taken}`);
    expect((await notice({ wrongPayment: { ...wrongPayment, isClosed: true } })).message).toContain(`${taken} Not everything of that payment is refunded, but the workspace Other was closed. Check it and open it again.`);
  });

  it('asks for a look at the credit notes', async () => {
    expect((await notice({ recordedPaise: 900_000, hasCreditNotes: true })).message).toMatch(/ Check the credit notes\.$/);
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
