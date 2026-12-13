import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { PaymentFailedError, PaymentNotFinishedError, PaymentUnconfirmedError, useRazorpayCheckout } from './use-razorpay-checkout';
import { api } from '@/api/client';

vi.mock('@/api/client', () => ({ api: { post: vi.fn() } }));

type Options = Record<string, any>;
let options: Options;
let failed: (response: unknown) => void;
/** What the person does in Razorpay's window. */
let act_: (opts: Options) => void;

beforeEach(() => {
  vi.mocked(api.post).mockReset().mockImplementation(async (url: string) => ({ data: { data: url.includes('order') ? { order_id: 'order_1', amount: 3_540_000, currency: 'INR', key_id: 'rzp_test_key' } : { ok: true } } }));
  window.Razorpay = class {
    constructor(given: Options) { options = given; }
    on(_event: string, handler: (response: unknown) => void) { failed = handler; }
    open() { queueMicrotask(() => act_(options)); }
  } as unknown as Window['Razorpay'];
});
afterEach(() => { delete window.Razorpay; });

const paid = { razorpay_order_id: 'order_1', razorpay_payment_id: 'pay_1', razorpay_signature: 'sig' };
const base = { plan: 'pro' as const, billing: 'yearly' as const, orderEndpoint: '/billing/upgrade-order', onSuccess: vi.fn() };

async function run(args: Partial<Parameters<ReturnType<typeof useRazorpayCheckout>['checkout']>[0]> = {}) {
  const { result } = renderHook(() => useRazorpayCheckout());
  let error: unknown;
  await act(async () => { await result.current.checkout({ ...base, ...args }).catch((err) => { error = err; }); });
  return error;
}

describe('the Razorpay window opened from our payment page', () => {
  it.each(['card', 'upi', 'netbanking'] as const)('opens on %s only', async (method) => {
    act_ = (o) => o.handler(paid);
    await run({ method, prefill: { name: 'Asha', email: 'asha@example.com' } });
    expect(options.config.display).toEqual({
      blocks: { chosen: { name: expect.stringMatching(/^Pay by /), instruments: [{ method }] } },
      sequence: ['block.chosen'],
      preferences: { show_default_blocks: false },
    });
    expect(options.retry).toEqual({ enabled: false });
    expect(options.prefill).toEqual({ name: 'Asha', email: 'asha@example.com' });
  });

  it('keeps the older callers’ window exactly as it was', async () => {
    act_ = (o) => o.handler(paid);
    await run();
    expect(options).not.toHaveProperty('config');
    expect(options).not.toHaveProperty('retry');
    expect(options.theme).toEqual({ color: '#4338ca' });
    expect(options.description).toBe('PRO plan (yearly)');
  });

  it('does not open the window when the order costs something other than what was shown', async () => {
    act_ = () => { throw new Error('should not open'); };
    const error = await run({ method: 'card', expectedAmountPaise: 100 });
    expect((error as Error).message).toMatch(/price changed/);
  });

  it('tells a closed window from a failed payment', async () => {
    act_ = (o) => o.modal.ondismiss();
    expect(await run({ method: 'card' })).toBeInstanceOf(PaymentNotFinishedError);
    act_ = (o) => { failed({ error: { description: 'Declined by bank' } }); o.modal.ondismiss(); };
    const error = await run({ method: 'card' });
    expect(error).toBeInstanceOf(PaymentFailedError);
    expect((error as Error).message).toBe('Declined by bank');
  });

  it('says a taken payment is unconfirmed, with its id, when our server cannot confirm it', async () => {
    act_ = (o) => o.handler(paid);
    const onSuccess = vi.fn().mockRejectedValue(new Error('Network Error'));
    const error = await run({ method: 'card', onSuccess });
    expect(error).toBeInstanceOf(PaymentUnconfirmedError);
    expect((error as PaymentUnconfirmedError).paymentId).toBe('pay_1');
  });
});
