import { connectionTestLimit, redact } from './connections.service';

describe('connection diagnostics', () => {
  it('redacts every secret value used and any query string, and caps the length', () => {
    expect(redact('token sk_live_123 rejected; retry with sk_live_123', ['sk_live_123'])).toBe('token [REDACTED] rejected; retry with [REDACTED]');
    expect(redact('GET https://erp.example.com/v2/ping?sig=abc&x=1 failed', [])).toBe('GET https://erp.example.com/v2/ping?[REDACTED] failed');
    expect(redact('x'.repeat(900), []).length).toBe(500);
    expect(redact('a b c', ['b'])).toBe('a b c'); // values this short are not secrets worth masking
  });

  it('reads the per-minute test limit', () => {
    expect(connectionTestLimit({})).toBe(5);
    expect(connectionTestLimit({ CONNECTION_TEST_LIMIT_PER_MINUTE: '2' })).toBe(2);
    expect(connectionTestLimit({ CONNECTION_TEST_LIMIT_PER_MINUTE: 'x' })).toBe(5);
  });
});
