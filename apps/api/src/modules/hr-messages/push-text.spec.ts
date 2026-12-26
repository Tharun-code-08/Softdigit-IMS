import { NOTICE_KINDS } from './my-notices';
import { PUSHES, SEVERAL } from './push-text';

describe('what a locked phone shows', () => {
  it('has a phrase for every kind of notice, and for no other', () => {
    expect(Object.keys(PUSHES).sort()).toEqual([...NOTICE_KINDS].sort());
  });

  it.each([...NOTICE_KINDS.map((kind) => [kind, PUSHES[kind].title]), ['SEVERAL', SEVERAL]])('%s gives no number, no reason and no word of pay', (_kind, title) => {
    expect(title).toMatch(/^[A-Z][A-Za-z -]{5,60}$/);
    expect(title).not.toMatch(/because|reason|why|salary|\bpay|paid|amount|sick|casual|earned|maternity|\bloss\b/i);
  });

  it('says of the team neither who asks nor for what', () => {
    for (const kind of ['TEAM_REQUEST', 'TEAM_REMINDER', 'TEAM_DECIDED'] as const) expect(PUSHES[kind].title).not.toMatch(/leave|permission|correction/i);
  });

  it('comes at night only when it is about the own request or shift, or about the login and the account', () => {
    const of = (about: string) => NOTICE_KINDS.filter((kind) => PUSHES[kind].about === about).sort();
    expect(of('SECURITY')).toEqual(['BANK_ACCOUNT', 'NEW_NUMBER', 'NEW_PHONE', 'SIGN_IN_CODE']);
    expect(of('OWN')).toEqual([
      'APPROVED', 'LEAVE_APPROVED', 'LEAVE_BY_HR', 'LEAVE_COUNTED_AGAIN', 'LEAVE_REJECTED', 'PERMISSION_APPROVED', 'PERMISSION_BY_HR', 'PERMISSION_COUNTED_AGAIN', 'PERMISSION_REJECTED',
      'REJECTED', 'REQUEST_MOVED', 'SHIFT_CHANGED',
    ]);
  });
});
