import { correctedRefundSum, type RefundLine } from './payment-history';

const line = (reference: string | undefined, amountPaise: number | undefined, source = 'razorpay-webhook'): RefundLine => ({ status: 'partially_refunded', source, reference, amountPaise });
/** 100 was paid. The refund "a" was recorded by hand. */
const sum = (refundedPaise: number, history: RefundLine[], recorded: number, amount: number) =>
  correctedRefundSum({ amountPaise: 100, refundedPaise, statusHistory: [{ status: 'paid', source: 'onboarding' }, ...history] }, 'a', recorded, amount);

describe('What is refunded in all after a correction', () => {
  it('adds up every refund, also when the sum was cut at what was paid', () => {
    // 100 by hand and 40 of the provider were cut at 100. The first is 60: 60 + 40.
    expect(sum(100, [line('a', 100, 'control-center'), line('b', 40)], 100, 60)).toBe(100);
    expect(sum(100, [line('a', 70, 'control-center'), line('b', 30)], 70, 20)).toBe(50);
    expect(sum(100, [line('a', 100, 'control-center')], 100, 60)).toBe(60);
  });

  it('never ends above what was paid or below nothing', () => {
    expect(sum(80, [line('a', 50, 'control-center'), line('b', 30)], 50, 90)).toBe(100);
    expect(sum(50, [line('a', 50, 'control-center')], 50, 0)).toBe(0);
  });

  it('takes the last line of each refund', () => {
    expect(sum(60, [line('b', 90, 'control-center'), line('a', 20, 'control-center'), line('b', 40)], 20, 10)).toBe(50);
    expect(sum(20, [line('b', 90, 'control-center'), line('a', 20, 'control-center'), { status: 'refund_removed', source: 'razorpay-webhook', reference: 'b', amountPaise: 0 }], 20, 10)).toBe(10);
  });

  it('counts refunds without an id each for itself', () => {
    expect(sum(40, [line('a', 20, 'control-center'), line(undefined, 10), line(undefined, 10)], 20, 30)).toBe(50);
  });

  it('takes the difference when a line has no amount', () => {
    expect(sum(70, [line(undefined, undefined), line('a', 30, 'control-center')], 30, 20)).toBe(60);
  });
});
