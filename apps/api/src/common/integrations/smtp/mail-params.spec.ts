import { MAIL_LIMITS, mailParamIssues, mailRecipients } from './mail-params';

describe('an email step', () => {
  it('writes to one to ten plain addresses, separated by commas, each once', () => {
    expect(mailRecipients('accounts@example.com')).toEqual(['accounts@example.com']);
    expect(mailRecipients(' owner@example.com , accounts@example.com,owner@example.com ')).toEqual(['owner@example.com', 'accounts@example.com']);
    expect(mailRecipients(Array.from({ length: 10 }, (_v, i) => `a${i}@example.com`).join(','))).toHaveLength(10);
    for (const bad of ['', ' , ', 'accounts', 'Accounts <accounts@example.com>', '{{customer.email}}', 'a@example.com; b@example.com', Array.from({ length: 11 }, (_v, i) => `a${i}@example.com`).join(','), ['a@example.com'], 7]) {
      expect(mailRecipients(bad)).toBeNull();
    }
  });

  it('is checked for real addresses, a one-line subject, known fields and no secret', () => {
    const ok = { connection: 'mail', to: 'accounts@example.com', subject: 'Invoice {{invoice.number}} is overdue', text: 'Balance {{ invoice.balance }} for {{customer.name}}.\nRun {{correlationId}}' };
    expect(mailParamIssues(ok)).toEqual([]);
    const codes = (params: Record<string, unknown>) => mailParamIssues({ ...ok, ...params }).map((i) => i.code);
    expect(mailParamIssues({ ...ok, to: '{{customer.email}}' })).toEqual([
      { code: 'BAD_MAIL', message: 'to: 1 to 10 email addresses, separated by commas; a field such as {{customer.email}} is not filled in here (messages to customers go through notify.customer)' },
    ]);
    expect(codes({ subject: '  ' })).toEqual(['BAD_MAIL']);
    expect(codes({ subject: 'Overdue\nBcc: x@evil.test' })).toEqual(['BAD_MAIL']);
    expect(codes({ subject: 'x'.repeat(MAIL_LIMITS.subject + 1) })).toEqual(['BAD_MAIL']);
    expect(codes({ text: 'x'.repeat(MAIL_LIMITS.text + 1) })).toEqual(['BAD_MAIL']);
    expect(codes({ text: 'Amount {{invoice.amount}} of {{order.number}}' })).toEqual(['UNKNOWN_FIELD', 'UNKNOWN_FIELD']);
    expect(mailParamIssues({ ...ok, text: 'Password {{secret:SMTP_PASSWORD}}' })).toEqual([{ code: 'BAD_TEMPLATE', message: 'text: a secret cannot go in a message' }]);
    // Missing or mistyped parameters are the contract's to report.
    expect(mailParamIssues({})).toEqual([]);
    expect(mailParamIssues(undefined)).toEqual([]);
  });
});
