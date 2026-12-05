import type { Job } from 'bullmq';
import { jobSummary, safeError } from './ops-queues.service';

describe('safeError', () => {
  it('passes plain text through and keeps empty values empty', () => {
    expect(safeError(null)).toBeNull();
    expect(safeError('')).toBeNull();
    expect(safeError('Export failed: sheet too large')).toBe('Export failed: sheet too large');
  });

  it.each([
    ['a bearer token', 'request failed: Authorization: Bearer abc.def-ghi_123', 'abc.def-ghi_123'],
    ['a database URL', 'connect ECONNREFUSED postgresql://app:hunter2@db.internal:5432/retail', 'hunter2'],
    ['a redis URL', 'redis://:s3cretpw@cache:6379 refused', 's3cretpw'],
    ['credentials in an https URL', 'GET https://user:pa55word@api.example.com/x failed', 'pa55word'],
    ['a token in a query string', 'GET https://api.example.com/v1?access_token=tok_live_998877&x=1 failed', 'tok_live_998877'],
    ['key=value secrets', 'config error password=Winter2026! api_key: zz-91-xx', 'Winter2026!'],
    ['a JWT', 'invalid token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0'],
    ['a provider key', 'provider said: invalid key sk-ant-REALLOOKINGKEY1234567', 'REALLOOKINGKEY1234567'],
    ['an AWS key', 'AccessDenied for AKIAABCDEFGHIJKLMNOP', 'ABCDEFGHIJKLMNOP'],
    ['a long hex secret', `hmac mismatch ${'a1'.repeat(32)}`, 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1'],
    ['a private key', 'bad pem -----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY----- end', 'MIIEow'],
  ])('removes %s', (_label, message, secret) => {
    const out = safeError(message)!;
    expect(out).not.toContain(secret);
    expect(out).toContain('[REDACTED]');
  });

  it('masks email addresses to a first letter and the domain', () => {
    expect(safeError('mailbox ravi.kumar@example.co.in unavailable')).toBe('mailbox r***@example.co.in unavailable');
  });

  it('shortens long text and flattens whitespace', () => {
    const out = safeError(`line one\n\n   line two ${'x'.repeat(900)}`, 50)!;
    expect(out.startsWith('line one line two')).toBe(true);
    expect(out.length).toBe(51);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('jobSummary', () => {
  it('shows references only, never the payload, with the error redacted', () => {
    const job = {
      id: '42', name: 'export', attemptsMade: 3, opts: { attempts: 3 }, timestamp: Date.UTC(2026, 11, 5), finishedOn: Date.UTC(2026, 11, 5, 0, 1),
      failedReason: 'upload to https://u:p4ss@bucket.example.com failed for ops@example.com',
      data: { correlationId: '0b5a3c2e-1111-4111-8111-111111111111', companyId: '22222222-2222-4222-8222-222222222222', rows: [{ customer: 'Secret Customer', phone: '9999999999' }], token: 'abc' },
    } as unknown as Job;
    const s = jobSummary(job);
    expect(s).toEqual({
      id: '42', name: 'export', attemptsMade: 3, attempts: 3,
      failedReason: 'upload to https://[REDACTED]@bucket.example.com failed for o***@example.com',
      queuedAt: '2026-12-05T00:00:00.000Z', finishedAt: '2026-12-05T00:01:00.000Z',
      correlationId: '0b5a3c2e-1111-4111-8111-111111111111', companyId: '22222222-2222-4222-8222-222222222222',
    });
    expect(JSON.stringify(s)).not.toMatch(/Secret Customer|9999999999|"abc"/);
  });

  it('drops references that are not ids', () => {
    const s = jobSummary({ id: '1', name: 'x', data: { correlationId: 'DROP TABLE', tenantId: '33333333-3333-4333-8333-333333333333' }, opts: {} } as unknown as Job);
    expect(s.correlationId).toBeNull();
    expect(s.companyId).toBe('33333333-3333-4333-8333-333333333333');
    expect(s.attempts).toBe(1);
  });
});
