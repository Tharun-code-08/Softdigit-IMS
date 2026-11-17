import { EgressBlockedError } from '@/common/net/safe-egress';
import { policyFor } from '@/common/workflow-engine/connectors/connector-test-kit';
import { keyMode, RazorpayError, razorpayKeyCheck, razorpayRequest, razorpayUrl, type RazorpayAccess } from './razorpay-api';
import { cancelLink, createOrFindLink, linkReference } from './razorpay-payment-links';

const KEY = { keyId: 'rzp_live_AbCdEf123456', keySecret: 'S3cretKey' };

/** Razorpay answering every call with `reply`; records what it was sent. */
function fake(reply: (path: string, method: string) => Response) {
  const sent: { url: string; method: string; auth: string }[] = [];
  const fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const { method, headers } = init as { method: string; headers: Record<string, string> };
    sent.push({ url: String(url), method, auth: headers.Authorization });
    return reply(new URL(String(url)).pathname, method);
  });
  const revealed = jest.fn(async () => KEY);
  const access: RazorpayAccess = { credentials: revealed };
  const call = { policy: policyFor('api.razorpay.com')(), deps: { resolve: async () => [{ address: '93.184.216.34', family: 4 as const }], fetch: fetch as never }, purpose: 'test' };
  return { sent, access, call, revealed };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('Razorpay API client', () => {
  it('builds v1 URLs and reads the mode from the key id', () => {
    expect(razorpayUrl('/payment_links', { reference_id: 'a b', skip: undefined })).toBe('https://api.razorpay.com/v1/payment_links?reference_id=a+b');
    expect([keyMode('rzp_test_x'), keyMode('rzp_live_x'), keyMode('other')]).toEqual(['test', 'live', null]);
  });

  it('sends the key as HTTP Basic credentials, never in the URL', async () => {
    const t = fake(() => json(200, { entity: 'collection', count: 0, items: [] }));
    expect(await razorpayKeyCheck(t.access, t.call)).toEqual({ mode: 'live' });
    expect(t.sent).toEqual([{ url: 'https://api.razorpay.com/v1/payments?count=1', method: 'GET', auth: `Basic ${Buffer.from('rzp_live_AbCdEf123456:S3cretKey').toString('base64')}` }]);
  });

  it('checks the egress allowlist before revealing the key', async () => {
    const t = fake(() => json(200, {}));
    await expect(razorpayRequest(t.access, 'GET', '/payments', {}, { ...t.call, policy: policyFor('elsewhere.example.com')() })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(t.revealed).not.toHaveBeenCalled();
    expect(t.sent).toHaveLength(0);
  });

  it("classifies Razorpay's answers: throttling and its own failures are retried, the rest need a person", async () => {
    const answer = async (status: number) => {
      const t = fake(() => json(status, { error: { code: 'BAD_REQUEST_ERROR', description: 'The amount must be at least INR 1.00' } }));
      return razorpayRequest(t.access, 'GET', '/payments', {}, t.call).catch((err: RazorpayError) => err);
    };
    expect(await answer(429)).toMatchObject({ retryable: true, status: 429 });
    expect(await answer(503)).toMatchObject({ retryable: true, status: 503 });
    expect(await answer(400)).toMatchObject({ retryable: false, status: 400, code: 'BAD_REQUEST_ERROR', message: 'HTTP 400: The amount must be at least INR 1.00' });
    // A refused key says so, and nothing it was sent.
    const refused = (await answer(401)) as RazorpayError;
    expect(refused).toMatchObject({ retryable: false, status: 401 });
    expect(refused.message).toContain('refused the API key');
    expect(refused.message).not.toContain('S3cretKey');
  });

  it('retries network trouble, and refuses an answer that is not JSON', async () => {
    const t = fake(() => {
      throw new Error('socket hang up');
    });
    await expect(razorpayRequest(t.access, 'GET', '/payments', {}, t.call)).rejects.toMatchObject({ retryable: true });
    const html = fake(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    await expect(razorpayRequest(html.access, 'GET', '/payments', {}, html.call)).rejects.toMatchObject({ retryable: true, status: 502 });
  });

  it("refuses a key id that would break the Basic header", async () => {
    const t = fake(() => json(200, {}));
    const access: RazorpayAccess = { credentials: async () => ({ keyId: 'rzp_live_a:b', keySecret: 'x' }) };
    await expect(razorpayRequest(access, 'GET', '/payments', {}, t.call)).rejects.toMatchObject({ retryable: false });
    expect(t.sent).toHaveLength(0);
  });
});

describe('Razorpay payment links', () => {
  it('numbers references by generation within the 40 characters Razorpay allows', () => {
    const id = '00000000-0000-4000-8000-0000000000f1';
    expect(linkReference(id, 1)).toBe(id);
    expect(linkReference(id, 2)).toBe(`${id}.2`);
    expect(linkReference(id, 99)).toHaveLength(39);
    expect(() => linkReference(id, 1000)).toThrow(RazorpayError);
  });

  it('does not take an unrelated refusal of a create for a duplicate reference', async () => {
    const t = fake((path, method) => (method === 'POST' ? json(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'amount is invalid' } }) : json(200, { payment_links: [] })));
    const input = { referenceId: 'ref-1', amount: 100, description: 'x', notify: { sms: false, email: false }, notes: {} };
    await expect(createOrFindLink(t.access, input, t.call)).rejects.toMatchObject({ status: 400, message: 'HTTP 400: amount is invalid' });
  });

  it('answers the link as it is when it can no longer be cancelled, and refuses when it is still open', async () => {
    const paid = fake((path) => (path.endsWith('/cancel') ? json(400, { error: { description: 'cannot cancel' } }) : json(200, { id: 'plink_9', status: 'paid', amount: 100, amount_paid: 100, short_url: 'u', reference_id: 'r' })));
    expect(await cancelLink(paid.access, 'plink_9', paid.call)).toMatchObject({ id: 'plink_9', status: 'paid' });
    const stuck = fake((path) => (path.endsWith('/cancel') ? json(400, { error: { description: 'cannot cancel' } }) : json(200, { id: 'plink_9', status: 'created', amount: 100, amount_paid: 0, short_url: 'u', reference_id: 'r' })));
    await expect(cancelLink(stuck.access, 'plink_9', stuck.call)).rejects.toMatchObject({ status: 400 });
  });
});
