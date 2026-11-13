import {
  assertAllowedHost,
  assertAllowedUrl,
  DEFAULT_EGRESS_LIMITS,
  EgressBlockedError,
  egressPolicyFromEnv,
  isBlockedAddress,
  pinnedLookup,
  resolvePublic,
  safeJsonRequest,
  safePostJson,
  safePostJsonForResponse,
  sanitizeHeaders,
  type EgressPolicy,
} from './safe-egress';

const policy: EgressPolicy = { ...DEFAULT_EGRESS_LIMITS, allowedHosts: ['hooks.example.com', '*.partner.example'] };
const publicIp = async () => [{ address: '93.184.216.34', family: 4 }];
const response = (status: number, location?: string) => ({
  status,
  headers: new Headers(location ? { location } : {}),
  body: { cancel: jest.fn().mockResolvedValue(undefined) },
});

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1', '127.8.9.10', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::a00:1', 'ff02::1', '2002:7f00:1::',
    'not-an-ip',
  ])('blocks %s', (ip) => expect(isBlockedAddress(ip)).toBe(true));

  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111'])('allows public %s', (ip) =>
    expect(isBlockedAddress(ip)).toBe(false),
  );
});

describe('assertAllowedUrl', () => {
  it('accepts an allowlisted https host, exact or by subdomain wildcard', () => {
    expect(assertAllowedUrl('https://hooks.example.com/a?b=1', policy).hostname).toBe('hooks.example.com');
    expect(assertAllowedUrl('https://api.partner.example/x', policy).hostname).toBe('api.partner.example');
  });

  it.each([
    ['http://hooks.example.com/', /https/],
    ['ftp://hooks.example.com/', /https/],
    ['https://user:pw@hooks.example.com/', /credentials/],
    ['https://hooks.example.com:8443/', /default https port/],
    ['https://127.0.0.1/', /IP address/],
    ['https://[::1]/', /IP address/],
    ['https://169.254.169.254/latest/meta-data/', /IP address/],
    ['https://2130706433/', /IP address/], // 127.0.0.1 as a decimal integer
    ['https://localhost/', /not allowed/],
    ['https://metadata.google.internal/', /not allowed/],
    ['https://evil.example.com/', /allowlist/],
    ['https://partner.example/', /allowlist/], // the wildcard covers subdomains only
    ['https://hooks.example.com.evil.test/', /allowlist/],
    ['not a url', /valid URL/],
  ])('blocks %s', (url, message) => {
    expect(() => assertAllowedUrl(url, policy)).toThrow(EgressBlockedError);
    expect(() => assertAllowedUrl(url, policy)).toThrow(message);
  });

  it('blocks everything when no allowlist is configured', () => {
    expect(() => assertAllowedUrl('https://hooks.example.com/', egressPolicyFromEnv({}))).toThrow(/allowlist/);
  });

  it('reads the allowlist from WEBHOOK_EGRESS_ALLOWED_HOSTS', () => {
    expect(egressPolicyFromEnv({ WEBHOOK_EGRESS_ALLOWED_HOSTS: ' Hooks.Example.com., *.partner.example ,' }).allowedHosts).toEqual([
      'hooks.example.com',
      '*.partner.example',
    ]);
  });
});

describe('assertAllowedHost', () => {
  it('holds a host that is not an HTTPS URL, such as a mail server, to the same allowlist, and names it in the refusal', () => {
    expect(assertAllowedHost('Hooks.Example.com.', policy, 'Mail server')).toBe('hooks.example.com');
    expect(assertAllowedHost('smtp.partner.example', policy, 'Mail server')).toBe('smtp.partner.example');
    for (const [host, message] of [
      ['mail.other.test', 'Mail server host mail.other.test is not on the egress allowlist'],
      ['partner.example', 'Mail server host partner.example is not on the egress allowlist'],
      ['10.0.0.25', 'Mail server URL must name a host, not an IP address'],
      ['[::1]', 'Mail server URL must name a host, not an IP address'],
      ['localhost', 'Mail server host localhost is not allowed'],
      ['mail.internal', 'Mail server host mail.internal is not allowed'],
    ] as const) {
      expect(() => assertAllowedHost(host, policy, 'Mail server')).toThrow(EgressBlockedError);
      expect(() => assertAllowedHost(host, policy, 'Mail server')).toThrow(message);
    }
  });
});

describe('resolvePublic / pinnedLookup', () => {
  it('refuses a host if any of its addresses is private (no round-robin smuggling)', async () => {
    const mixed = async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }];
    await expect(resolvePublic('hooks.example.com', mixed)).rejects.toThrow(/non-public/);
  });

  it('refuses a host that does not resolve', async () => {
    await expect(resolvePublic('x', async () => [])).rejects.toThrow(/did not resolve/);
    await expect(resolvePublic('x', async () => { throw new Error('ENOTFOUND'); })).rejects.toThrow(/did not resolve/);
  });

  it('checks the address at connect time, so a rebinding answer is refused', async () => {
    let calls = 0;
    const rebinding = async () => (calls++ === 0 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]);
    await expect(resolvePublic('hooks.example.com', rebinding)).resolves.toHaveLength(1);
    const lookup = pinnedLookup(rebinding);
    const err = await new Promise<NodeJS.ErrnoException | null>((done) => lookup('hooks.example.com', {}, (e) => done(e)));
    expect(err?.code).toBe('EGRESS_BLOCKED');
  });

  it('answers in the shape net.connect asks for', async () => {
    const lookup = pinnedLookup(publicIp);
    const single = await new Promise<[unknown, unknown]>((done) => lookup('h', {}, (_e, a, f) => done([a, f])));
    expect(single).toEqual(['93.184.216.34', 4]);
    const all = await new Promise<unknown>((done) => lookup('h', { all: true }, (_e, a) => done(a)));
    expect(all).toEqual([{ address: '93.184.216.34', family: 4 }]);
  });
});

describe('sanitizeHeaders', () => {
  it('keeps ordinary headers', () => {
    expect(sanitizeHeaders({ Authorization: 'Bearer x', 'X-Signature': 'abc' }, policy)).toEqual({ Authorization: 'Bearer x', 'X-Signature': 'abc' });
  });

  it.each([
    [{ Host: 'internal.svc' }, /may not be set/],
    [{ 'Transfer-Encoding': 'chunked' }, /may not be set/],
    [{ 'X-A': 'a\r\nInjected: 1' }, /invalid or oversized/],
    [{ 'X-A': 'x'.repeat(2000) }, /invalid or oversized/],
    [{ 'bad name': 'x' }, /invalid/],
    [Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`X-${i}`, 'v'])), /At most 20/],
  ])('refuses %j', (headers, message) => {
    expect(() => sanitizeHeaders(headers as Record<string, string>, policy)).toThrow(message);
  });
});

describe('safePostJson', () => {
  it('posts JSON with manual redirects, a timeout signal and a pinned dispatcher', async () => {
    const fetch = jest.fn().mockResolvedValue(response(204));
    await expect(safePostJson('https://hooks.example.com/in', { a: 1 }, {}, policy, { resolve: publicIp, fetch: fetch as never })).resolves.toEqual({
      status: 204,
      url: 'https://hooks.example.com/in',
    });
    const init = fetch.mock.calls[0][1];
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', body: '{"a":1}', headers: { 'content-type': 'application/json' } });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.dispatcher).toBeDefined();
  });

  it('refuses an oversized payload before any request', async () => {
    const fetch = jest.fn();
    await expect(
      safePostJson('https://hooks.example.com/in', { big: 'x'.repeat(70 * 1024) }, {}, policy, { resolve: publicIp, fetch: fetch as never }),
    ).rejects.toThrow(/payload exceeds/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a host resolving to a private address before any request', async () => {
    const fetch = jest.fn();
    await expect(
      safePostJson('https://hooks.example.com/in', {}, {}, policy, { resolve: async () => [{ address: '192.168.0.10', family: 4 }], fetch: fetch as never }),
    ).rejects.toThrow(/non-public/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('follows a 307/308 to another allowlisted host, re-checking it', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce(response(308, 'https://api.partner.example/v2'))
      .mockResolvedValueOnce(response(200));
    const res = await safePostJson('https://hooks.example.com/in', {}, {}, policy, { resolve: publicIp, fetch: fetch as never });
    expect(res).toEqual({ status: 200, url: 'https://api.partner.example/v2' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a redirect to an internal address', response(307, 'https://169.254.169.254/latest/meta-data'), /IP address/],
    ['a redirect to an unallowlisted host', response(307, 'https://evil.test/'), /allowlist/],
    ['a redirect to http', response(308, 'http://hooks.example.com/in'), /https/],
    ['a 302 (would change the method)', response(302, 'https://hooks.example.com/b'), /not followed/],
    ['a redirect with no location', response(307), /not followed/],
  ])('refuses %s', async (_label, first, message) => {
    const fetch = jest.fn().mockResolvedValueOnce(first);
    await expect(safePostJson('https://hooks.example.com/in', {}, {}, policy, { resolve: publicIp, fetch: fetch as never })).rejects.toThrow(message);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('with the real fetch, the socket uses the checked address: a rebinding answer at connect time is refused', async () => {
    let calls = 0;
    const rebinding = async () => (calls++ === 0 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]);
    const err = await safePostJson('https://hooks.example.com/in', {}, {}, policy, { resolve: rebinding }).catch((e: Error & { cause?: { code?: string } }) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error & { cause?: { code?: string } }).cause?.code).toBe('EGRESS_BLOCKED');
    expect(calls).toBe(2); // pre-check, then the socket's own lookup
  });

  it('stops after maxRedirects', async () => {
    const fetch = jest.fn().mockResolvedValue(response(307, 'https://hooks.example.com/loop'));
    await expect(safePostJson('https://hooks.example.com/in', {}, {}, policy, { resolve: publicIp, fetch: fetch as never })).rejects.toThrow(
      /too many times/,
    );
    expect(fetch).toHaveBeenCalledTimes(policy.maxRedirects + 1);
  });
});

describe('safePostJsonForResponse', () => {
  const deps = (res: Response) => ({ resolve: publicIp, fetch: jest.fn().mockResolvedValue(res) as never });

  it('posts JSON and returns the status, the body and the headers', async () => {
    const d = deps(new Response('{"data":{"ok":true}}', { status: 200, headers: { 'x-shopify-api-version': '2026-10' } }));
    const res = await safePostJsonForResponse('https://hooks.example.com/graphql', { query: '{ ok }' }, { 'X-Token': 't' }, policy, d);
    expect(res).toMatchObject({ status: 200, body: '{"data":{"ok":true}}' });
    expect(res.headers.get('x-shopify-api-version')).toBe('2026-10');
    const init = (d.fetch as unknown as jest.Mock).mock.calls[0][1];
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', body: '{"query":"{ ok }"}', headers: { 'X-Token': 't', 'content-type': 'application/json', accept: 'application/json' } });
  });

  it('follows no redirect, since the request carries a token, and refuses an oversized answer', async () => {
    await expect(
      safePostJsonForResponse('https://hooks.example.com/graphql', {}, {}, policy, deps(new Response(null, { status: 307, headers: { location: 'https://hooks.example.com/b' } }))),
    ).rejects.toThrow(/not followed/);
    await expect(safePostJsonForResponse('https://hooks.example.com/graphql', {}, {}, policy, deps(new Response('x'.repeat(2000))), 1000)).rejects.toThrow(/exceeds 1000 bytes/);
  });
});

describe('safeJsonRequest', () => {
  const deps = (res: Response) => ({ resolve: publicIp, fetch: jest.fn().mockResolvedValue(res) as never });

  it('sends a GET without a body and reads the answer and its headers', async () => {
    const d = deps(new Response('[{"id":1}]', { status: 200, headers: { 'x-wp-total': '7' } }));
    const res = await safeJsonRequest('GET', 'https://hooks.example.com/wp-json/wc/v3/products?per_page=1', undefined, { Authorization: 'Basic x' }, policy, d);
    expect(res).toMatchObject({ status: 200, body: '[{"id":1}]' });
    expect(res.headers.get('x-wp-total')).toBe('7');
    const init = (d.fetch as unknown as jest.Mock).mock.calls[0][1];
    expect(init).toMatchObject({ method: 'GET', redirect: 'manual', headers: { Authorization: 'Basic x', accept: 'application/json' } });
    expect(init.body).toBeUndefined();
    expect(init.headers['content-type']).toBeUndefined();
  });

  it('POSTs JSON, follows no redirect and bounds the request and the answer', async () => {
    const d = deps(new Response('{"id":9}', { status: 201 }));
    await expect(safeJsonRequest('POST', 'https://hooks.example.com/wp-json/wc/v3/orders', { status: 'completed' }, {}, policy, d)).resolves.toMatchObject({ status: 201 });
    expect((d.fetch as unknown as jest.Mock).mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"status":"completed"}', headers: { 'content-type': 'application/json' } });
    await expect(
      safeJsonRequest('GET', 'https://hooks.example.com/x', undefined, {}, policy, deps(new Response(null, { status: 301, headers: { location: 'https://www.hooks.example.com/x' } }))),
    ).rejects.toThrow(/not followed/);
    await expect(safeJsonRequest('POST', 'https://hooks.example.com/x', { big: 'x'.repeat(policy.maxBodyBytes) }, {}, policy, deps(new Response('{}')))).rejects.toThrow(/Request body exceeds/);
    await expect(safeJsonRequest('GET', 'https://hooks.example.com/x', undefined, {}, policy, deps(new Response('x'.repeat(2000))), 1000)).rejects.toThrow(/exceeds 1000 bytes/);
    await expect(safeJsonRequest('GET', 'https://evil.example.org/x', undefined, {}, policy, deps(new Response('{}')))).rejects.toBeInstanceOf(EgressBlockedError);
  });
});
