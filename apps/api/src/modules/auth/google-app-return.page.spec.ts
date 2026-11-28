import { appReturnUrl, sendAppReturnPage } from './google-app-return.page';

function fakeResponse() {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 0, body: '', contentType: '',
    setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; },
    status(code: number) { this.statusCode = code; return this; },
    type(t: string) { this.contentType = t; return this; },
    send(body: string) { this.body = body; return this; },
  };
  return { res, headers };
}

describe('phone app Google return page (mobile A8)', () => {
  it('opens the app and keeps a button; no scripts, never cached or framed', () => {
    const { res, headers } = fakeResponse();
    sendAppReturnPage(res as never, 200, { title: 'Signed in with Google', message: 'Going back…', appUrl: appReturnUrl('retailims://auth/google', { code: 'abc_DEF-123' }) });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<meta http-equiv="refresh" content="0;url=retailims://auth/google?code=abc_DEF-123">');
    expect(res.body).toContain('href="retailims://auth/google?code=abc_DEF-123"');
    expect(res.body).not.toContain('<script');
    expect(headers['content-security-policy']).toContain("default-src 'none'");
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['x-frame-options']).toBe('DENY');
  });

  it('escapes what it shows', () => {
    const { res } = fakeResponse();
    sendAppReturnPage(res as never, 200, { title: '<b>x</b>', message: '"quoted"', appUrl: 'retailims://auth/google?error=a"b<c' });
    expect(res.body).not.toContain('<b>x</b>');
    expect(res.body).not.toContain('a"b<c');
    expect(res.body).toContain('a&quot;b&lt;c');
  });

  it('with nowhere safe to go, only says to go back to the app', () => {
    const { res } = fakeResponse();
    sendAppReturnPage(res as never, 400, { title: 'This sign-in link has expired', message: 'Go back to the app.', appUrl: null });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('http-equiv="refresh"');
    expect(res.body).not.toContain('href=');
  });

  it('adds the code or the error to the app address', () => {
    expect(appReturnUrl('retailims://auth/google', { error: 'cancelled' })).toBe('retailims://auth/google?error=cancelled');
    expect(appReturnUrl('exp://10.0.2.2:8081/--/auth/google', { code: 'x' })).toBe('exp://10.0.2.2:8081/--/auth/google?code=x');
  });
});
