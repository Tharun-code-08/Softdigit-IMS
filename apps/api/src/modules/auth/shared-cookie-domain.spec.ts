import { sharedCookieDomain } from './shared-cookie-domain';

describe('sharedCookieDomain', () => {
  const app = 'https://app.softdigitconsulting.com';

  it('is the parent domain for the landing page, www and the app itself', () => {
    expect(sharedCookieDomain(app, 'softdigitconsulting.com')).toBe('softdigitconsulting.com');
    expect(sharedCookieDomain(app, 'www.softdigitconsulting.com')).toBe('softdigitconsulting.com');
    expect(sharedCookieDomain(app, 'app.softdigitconsulting.com')).toBe('softdigitconsulting.com');
  });

  it('stays host-only for other sites, local development and odd configuration', () => {
    expect(sharedCookieDomain(app, 'evil-softdigitconsulting.com')).toBeNull();
    expect(sharedCookieDomain(app, 'example.org')).toBeNull();
    expect(sharedCookieDomain('http://127.0.0.1:5200', '127.0.0.1')).toBeNull();
    expect(sharedCookieDomain('http://localhost:5200', 'localhost')).toBeNull();
    expect(sharedCookieDomain('https://example.com', 'example.com')).toBeNull();
    expect(sharedCookieDomain(undefined, 'softdigitconsulting.com')).toBeNull();
    expect(sharedCookieDomain('not a url', 'softdigitconsulting.com')).toBeNull();
  });
});
