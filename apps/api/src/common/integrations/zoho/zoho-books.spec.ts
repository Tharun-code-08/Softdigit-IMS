import { DEFAULT_EGRESS_LIMITS, EgressBlockedError, type EgressPolicy } from '@/common/net/safe-egress';
import { ZOHO_BOOKS_URL, zohoAccountsUrl, ZohoError, zohoOrganizations, zohoRequest, zohoUrl, type ZohoAccess } from './zoho-books';

const policy: EgressPolicy = { ...DEFAULT_EGRESS_LIMITS, allowedHosts: ['www.zohoapis.in'] };
const resolve = async () => [{ address: '136.143.190.10', family: 4 }];
const reply = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function setup(replies: Response[], opts: { refresh?: boolean; tokenError?: Error & { retryable?: boolean } } = {}) {
  const fetch = jest.fn(async (_url: unknown, _init?: unknown) => replies.shift() ?? reply(500, {}));
  let n = 0;
  const token = jest.fn(async () => {
    if (opts.tokenError) throw opts.tokenError;
    n += 1;
    return `1000.token${n}`;
  });
  const dropToken = jest.fn();
  const access: ZohoAccess = { apiRoot: 'https://www.zohoapis.in/books/v3', organizationId: '60012345', token, ...(opts.refresh === false ? {} : { dropToken }) };
  const call = { policy, deps: { resolve, fetch: fetch as never }, purpose: 'test' };
  return { fetch, token, dropToken, access, call };
}
const failure = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as ZohoError);
const init = (fetch: jest.Mock, n = 0) => fetch.mock.calls[n][1] as { method: string; headers: Record<string, string>; redirect: string };

describe('Zoho Books data centres', () => {
  it("takes an organization's API root in a data centre with an Accounts server, and finds that server", () => {
    expect(zohoAccountsUrl('https://www.zohoapis.in/books/v3')).toBe('https://accounts.zoho.in');
    expect(zohoAccountsUrl('https://www.zohoapis.ca/books/v3/')).toBe('https://accounts.zohocloud.ca');
    expect(zohoAccountsUrl('https://www.zohoapis.com.au/books/v3')).toBe('https://accounts.zoho.com.au');
    expect(zohoAccountsUrl('https://www.zohoapis.com/books/v3')).toBe('https://accounts.zoho.com');
    // China has no Accounts server in Zoho's list; other paths and hosts are not an API root.
    for (const url of ['https://www.zohoapis.com.cn/books/v3', 'https://www.zohoapis.in/books/v2', 'https://books.zoho.in', 'http://www.zohoapis.in/books/v3', 'https://www.zohoapis.in.evil.example/books/v3']) {
      expect(ZOHO_BOOKS_URL.test(url)).toBe(false);
      expect(zohoAccountsUrl(url)).toBeNull();
    }
  });

  it('sends the organization with every request', () => {
    expect(zohoUrl({ apiRoot: 'https://www.zohoapis.in/books/v3/', organizationId: '60012345' }, '/invoices', { page: 2, search: undefined })).toBe(
      'https://www.zohoapis.in/books/v3/invoices?organization_id=60012345&page=2',
    );
  });
});

describe('zohoRequest', () => {
  it('sends the token as Zoho-oauthtoken in the header, never in the URL, and returns the answer', async () => {
    const t = setup([reply(200, { code: 0, message: 'success', invoice: { invoice_id: '9' } })]);
    await expect(zohoRequest<{ invoice: { invoice_id: string } }>(t.access, 'GET', '/invoices/9', {}, t.call)).resolves.toEqual({
      data: { code: 0, message: 'success', invoice: { invoice_id: '9' } },
      status: 200,
    });
    expect(String(t.fetch.mock.calls[0][0])).toBe('https://www.zohoapis.in/books/v3/invoices/9?organization_id=60012345');
    expect(init(t.fetch)).toMatchObject({ method: 'GET', redirect: 'manual', headers: { Authorization: 'Zoho-oauthtoken 1000.token1' } });
  });

  it('checks the data centre against the egress allowlist before a token is fetched', async () => {
    const t = setup([]);
    await expect(zohoRequest(t.access, 'GET', '/organizations', {}, { ...t.call, policy: { ...policy, allowedHosts: ['hooks.example.com'] } })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(t.token).not.toHaveBeenCalled();
  });

  it('fetches a fresh token once when Zoho refuses one', async () => {
    const t = setup([reply(401, { code: 57, message: 'You are not authorized to perform this operation' }), reply(200, { code: 0, organizations: [] })]);
    await expect(zohoRequest(t.access, 'GET', '/organizations', {}, t.call)).resolves.toMatchObject({ status: 200 });
    expect(t.dropToken).toHaveBeenCalledTimes(1);
    expect(init(t.fetch, 1).headers.Authorization).toBe('Zoho-oauthtoken 1000.token2');
  });

  it("reports Zoho's code and message, and retries the per-minute and concurrent limits and its own errors, not the daily limit", async () => {
    const t = setup([
      reply(404, { code: 1002, message: 'Invoice does not exist.' }),
      reply(429, { code: 44, message: 'For security reasons your organization has been blocked as it have exceeded the maximum number of requests per minute.' }),
      reply(429, { code: 1070, message: 'You have reached the maximum number of in process requests allowed.' }),
      reply(429, { code: 45, message: 'The API call for this organization has exceeded the maximum call rate limit of 1000.' }),
      reply(500, { code: 1000, message: 'Internal error' }),
      reply(400, '<html>bad</html>'),
      reply(200, '<html>ok</html>'),
    ]);
    const send = () => failure(zohoRequest(t.access, 'GET', '/invoices/1', {}, t.call));
    expect(await send()).toMatchObject({ message: '1002: Invoice does not exist.', retryable: false, status: 404, code: 1002 });
    expect(await send()).toMatchObject({ retryable: true, code: 44 });
    expect(await send()).toMatchObject({ retryable: true, code: 1070 });
    expect(await send()).toMatchObject({ message: expect.stringMatching(/maximum call rate limit of 1000\. \(the plan's daily API limit; it resets tomorrow\)$/), retryable: false, code: 45 });
    expect(await send()).toMatchObject({ message: '1000: Internal error', retryable: true });
    expect(await send()).toMatchObject({ message: 'Zoho refused the request (HTTP 400)', retryable: false });
    expect(await send()).toMatchObject({ message: 'Zoho did not answer JSON (HTTP 200)', retryable: false });
  });

  it('treats network trouble as retryable, and a token that cannot be had as the token endpoint says', async () => {
    const t = setup([]);
    t.fetch.mockRejectedValueOnce(new Error('connect ETIMEDOUT'));
    expect(await failure(zohoRequest(t.access, 'GET', '/organizations', {}, t.call))).toMatchObject({ message: 'connect ETIMEDOUT', retryable: true });
    const refused = setup([], { tokenError: Object.assign(new Error('token endpoint refused the request (invalid_client)'), { retryable: false }) });
    expect(await failure(zohoRequest(refused.access, 'GET', '/organizations', {}, refused.call))).toMatchObject({ message: 'access token: token endpoint refused the request (invalid_client)', retryable: false });
    expect(refused.fetch).not.toHaveBeenCalled();
  });
});

describe('zohoOrganizations', () => {
  it('lists the organizations the token reaches', async () => {
    const t = setup([
      reply(200, {
        code: 0,
        message: 'success',
        organizations: [
          { organization_id: '60012345', name: 'Acme Traders', currency_code: 'INR', plan_name: 'PROFESSIONAL', is_org_active: true },
          { organization_id: 60099, name: 'Old Co', is_org_active: false },
        ],
      }),
    ]);
    await expect(zohoOrganizations(t.access, t.call)).resolves.toEqual([
      { organizationId: '60012345', name: 'Acme Traders', currencyCode: 'INR', planName: 'PROFESSIONAL', active: true },
      { organizationId: '60099', name: 'Old Co', currencyCode: null, planName: null, active: false },
    ]);
    await expect(zohoOrganizations(t.access, setup([reply(200, { code: 0 })]).call)).rejects.toThrow(/list of organizations/);
  });
});
