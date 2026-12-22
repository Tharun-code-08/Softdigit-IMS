import { describe, expect, it } from 'vitest';
import { DEFAULT_AFTER_LOGIN, safeRedirectPath } from './safe-redirect';

describe('safeRedirectPath', () => {
  it('lands on the Overview when there is no return path', () => {
    expect(DEFAULT_AFTER_LOGIN).toBe('/overview');
  });

  it.each(['/tenants', '/tenants/7a0a4d1e/publish', '/tenants?tab=config#x'])('keeps a same-app path: %s', (path) => {
    expect(safeRedirectPath(path)).toBe(path);
  });

  it.each([
    ['protocol-relative', '//evil.example'],
    ['backslash host', '/\\evil.example'],
    ['double backslash', '/\\\\evil.example'],
    ['backslash later', '/tenants\\..\\\\evil.example'],
    ['tab trick', '/\t/evil.example'],
    ['newline', '/tenants\n//evil.example'],
    ['absolute URL', 'https://evil.example/tenants'],
    ['javascript: URL', 'javascript:alert(1)'],
    ['relative path', 'tenants'],
    ['empty', ''],
    ['not a string', { pathname: '/tenants' }],
    ['missing', undefined],
  ])('falls back for %s', (_label, from) => {
    expect(safeRedirectPath(from)).toBe(DEFAULT_AFTER_LOGIN);
  });
});
