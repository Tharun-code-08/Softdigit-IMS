import { DEFAULT_EGRESS_LIMITS } from '@/common/net/safe-egress';
import { ActionRegistry, ActionContext, WebhookAction } from './action-registry';

const ctx: ActionContext = { companyId: 'co', invoiceId: 'inv', invoiceNumber: 'INV-1', balanceDue: 1000 };

describe('ActionRegistry', () => {
  const reg = new ActionRegistry();

  it('registers built-in actions', () => {
    expect(reg.has('webhook')).toBe(true);
    expect(reg.has('notify.customer')).toBe(true);
    expect(reg.has('approval')).toBe(true);
    expect(reg.has('crm.update')).toBe(true);
  });

  it('treats notify.customer as routed via the dispatch pipeline', async () => {
    const res = await reg.execute({ type: 'notify.customer', tone: 'firm' }, ctx);
    expect(res.performed).toBe(true);
    expect(res.detail).toMatch(/dispatch pipeline/);
  });

  it('reports deferred integrations as not performed', async () => {
    const res = await reg.execute({ type: 'crm.update' }, ctx);
    expect(res.performed).toBe(false);
    expect(res.detail).toMatch(/deferred/);
  });

  it('returns a safe no-op for an unregistered action', async () => {
    const res = await reg.execute({ type: 'nope' }, ctx);
    expect(res.performed).toBe(false);
    expect(res.detail).toMatch(/no action registered/);
  });

  it('signals approval as awaiting a human decision', async () => {
    const res = await reg.execute({ type: 'approval' }, ctx);
    expect(res.performed).toBe(true);
    expect(res.detail).toMatch(/awaiting human/);
  });
});

describe('ActionRegistry metadata', () => {
  it('marks deferred placeholders as non-executable', () => {
    const meta = new ActionRegistry().describe();
    expect(meta.find((a) => a.type === 'webhook')).toMatchObject({ type: 'webhook', executable: true });
    expect(meta.find((a) => a.type === 'crm.update')).toMatchObject({ type: 'crm.update', executable: false });
    expect(meta.find((a) => a.type === 'approval')?.executable).toBe(true);
  });
});

describe('WebhookAction', () => {
  const policy = () => ({ ...DEFAULT_EGRESS_LIMITS, allowedHosts: ['hook.test'] });
  const resolve = async () => [{ address: '93.184.216.34', family: 4 }];
  const response = (status: number) => ({ status, headers: new Headers(), body: null });

  it('does nothing when no url is configured', async () => {
    const res = await new WebhookAction(policy, { resolve }).execute(ctx, {});
    expect(res.performed).toBe(false);
    expect(res.detail).toMatch(/no url/);
  });

  it('POSTs to an allowlisted https url and reports success, with the correlation id', async () => {
    const fetchMock = jest.fn().mockResolvedValue(response(200));
    const res = await new WebhookAction(policy, { resolve, fetch: fetchMock as never }).execute(
      { ...ctx, correlationId: 'corr-1' },
      { url: 'https://hook.test/x' },
    );
    expect(res.performed).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://hook.test/x');
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', headers: expect.objectContaining({ 'X-Correlation-Id': 'corr-1', 'X-SoftdigitIMS-Webhook-Version': '1' }) });
    // The default body says which version of the delivery contract it is.
    expect(JSON.parse((init as { body: string }).body)).toMatchObject({ version: 1, event: 'workflow.action', context: expect.objectContaining({ correlationId: 'corr-1' }) });
  });

  it('blocks an unallowlisted or private destination without any request', async () => {
    const fetchMock = jest.fn();
    const action = new WebhookAction(policy, { resolve, fetch: fetchMock as never });
    for (const url of ['https://evil.test/x', 'http://hook.test/x', 'https://169.254.169.254/latest/meta-data', 'https://localhost/x']) {
      const res = await action.execute(ctx, { url });
      expect(res).toMatchObject({ performed: false, detail: expect.stringMatching(/^webhook: blocked/) });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('degrades to not-performed (never throws) on a network error', async () => {
    const fetchMock = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const res = await new WebhookAction(policy, { resolve, fetch: fetchMock as never }).execute(ctx, { url: 'https://hook.test/x' });
    expect(res.performed).toBe(false);
    expect(res.detail).toMatch(/ECONNREFUSED/);
  });

  it('targets a saved connection: its base URL + path, its headers with secrets filled at send time', async () => {
    const fetchMock = jest.fn().mockResolvedValue(response(200));
    const connections = jest.fn(async (name: string) =>
      name === 'erp' ? { baseUrl: 'https://hook.test/v2/', headers: { Authorization: 'Bearer {{secret:ERP}}', 'X-Tenant': 'a' } } : null,
    );
    const secrets = jest.fn(async () => 'sk_erp');
    const action = new WebhookAction(policy, { resolve, fetch: fetchMock as never }, secrets, connections);
    const res = await action.execute(ctx, { connection: 'erp', path: '/orders', headers: { 'X-Tenant': 'b' } });
    expect(res.performed).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://hook.test/v2/orders');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer sk_erp', 'X-Tenant': 'b' });

    const gone = await action.execute(ctx, { connection: 'deleted' });
    expect(gone).toEqual({ performed: false, detail: 'webhook: no connection named deleted', retryable: false });
  });

  it("refuses a Shopify connection, which is the store's Admin API, without revealing or sending anything", async () => {
    const fetchMock = jest.fn();
    const secrets = jest.fn(async () => 'shpat');
    const action = new WebhookAction(policy, { resolve, fetch: fetchMock as never }, secrets, async () => ({
      kind: 'SHOPIFY',
      baseUrl: 'https://hook.test',
      headers: { 'X-Shopify-Access-Token': '{{secret:SHOP}}' },
    }));
    expect(await action.execute(ctx, { connection: 'store' })).toEqual({
      performed: false,
      detail: 'webhook: store is a SHOPIFY connection; a webhook needs a REST connection',
      retryable: false,
    });
    expect(secrets).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks a connection target against the allowlist before revealing its secrets', async () => {
    const secrets = jest.fn(async () => 'sk');
    const action = new WebhookAction(policy, { resolve, fetch: jest.fn() as never }, secrets, async () => ({ baseUrl: 'https://evil.test', headers: { Authorization: 'Bearer {{secret:X}}' } }));
    expect((await action.execute(ctx, { connection: 'c' })).detail).toMatch(/^webhook: blocked: .*allowlist/);
    expect(secrets).not.toHaveBeenCalled();
  });

  it("sends a connection's OAuth token, and on a 401 drops it and retries once with a fresh one", async () => {
    const tokens = ['tok-1', 'tok-2'];
    const oauth = { bearer: jest.fn(async () => tokens[0]), drop: jest.fn(() => tokens.shift()) };
    const connections = async () => ({ baseUrl: 'https://hook.test/api', headers: {}, oauth });
    const fetchMock = jest.fn().mockResolvedValueOnce(response(401)).mockResolvedValueOnce(response(200));
    const action = new WebhookAction(policy, { resolve, fetch: fetchMock as never }, undefined, connections);

    const res = await action.execute(ctx, { connection: 'erp', path: '/orders' });
    expect(res).toMatchObject({ performed: true });
    expect(fetchMock.mock.calls.map(([, init]) => (init as { headers: Record<string, string> }).headers.Authorization)).toEqual(['Bearer tok-1', 'Bearer tok-2']);
    expect(oauth.drop).toHaveBeenCalledTimes(1);

    // Rejected again with a fresh token: final, not retried in a loop.
    fetchMock.mockReset().mockResolvedValue(response(401));
    expect(await action.execute(ctx, { connection: 'erp' })).toMatchObject({ performed: false, detail: 'webhook: HTTP 401', retryable: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports a token failure without sending anything, retryable only when the endpoint may answer later', async () => {
    const failing = (retryable: boolean) => ({
      bearer: jest.fn(async () => {
        throw Object.assign(new Error('token endpoint answered HTTP 503'), { retryable });
      }),
      drop: jest.fn(),
    });
    const fetchMock = jest.fn();
    const action = (oauth: ReturnType<typeof failing>) =>
      new WebhookAction(policy, { resolve, fetch: fetchMock as never }, undefined, async () => ({ baseUrl: 'https://hook.test', headers: {}, oauth }));
    expect(await action(failing(true)).execute(ctx, { connection: 'erp' })).toEqual({ performed: false, detail: 'webhook: oauth: token endpoint answered HTTP 503', retryable: true });
    expect((await action(failing(false)).execute(ctx, { connection: 'erp' })).retryable).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the body template filled in for the run, instead of the workflow context', async () => {
    const fetchMock = jest.fn().mockResolvedValue(response(200));
    const fields = jest.fn(async () => ({ 'invoice.number': 'INV-7', 'invoice.balance': 41.5 }));
    const action = new WebhookAction(policy, { resolve, fetch: fetchMock as never }, undefined, undefined, fields);
    const res = await action.execute(
      { ...ctx, correlationId: 'c-1', workflowKey: 'invoice-dunning', invoiceId: 'inv-1' },
      { url: 'https://hook.test/x', body: { number: '{{invoice.number}}', due: '{{invoice.balance}}', ref: '{{workflow.key}}/{{correlationId}}' } },
    );
    expect(res.performed).toBe(true);
    // A template's body is the template's alone; the version goes in the header.
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ number: 'INV-7', due: 41.5, ref: 'invoice-dunning/c-1' });
    expect((fetchMock.mock.calls[0][1] as { headers: Record<string, string> }).headers).toMatchObject({ 'X-SoftdigitIMS-Webhook-Version': '1' });
    expect(fields).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: 'inv-1' }), new Set(['invoice']));

    // Without a template, the workflow context goes as before.
    await action.execute(ctx, { url: 'https://hook.test/x' });
    expect(JSON.parse((fetchMock.mock.calls[1][1] as { body: string }).body)).toMatchObject({ event: 'workflow.action', context: expect.objectContaining({ companyId: ctx.companyId }) });
  });

  it("sends nothing when the body's fields cannot be read, and retries later", async () => {
    const fetchMock = jest.fn();
    const action = new WebhookAction(policy, { resolve, fetch: fetchMock as never }, undefined, undefined, async () => {
      throw new Error('connection reset');
    });
    expect(await action.execute(ctx, { url: 'https://hook.test/x', body: { n: '{{invoice.number}}' } })).toEqual({
      performed: false,
      detail: 'webhook: could not read the fields for its body',
      retryable: true,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends nothing when no allowlist is configured', async () => {
    const fetchMock = jest.fn();
    const res = await new WebhookAction(() => ({ ...DEFAULT_EGRESS_LIMITS, allowedHosts: [] }), { resolve, fetch: fetchMock as never }).execute(ctx, {
      url: 'https://hook.test/x',
    });
    expect(res.detail).toMatch(/not on the egress allowlist/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
