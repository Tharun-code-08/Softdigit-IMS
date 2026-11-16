import { type RepostLine, sameLines } from './ledger-repost.service';

const line = (code: string, debit: string, credit: string, party: string | null = null): RepostLine => ({ account: { id: `a-${code}`, code, name: code }, shop: 'Main', party, debit, credit });

describe('ledger repost', () => {
  it('compares two vouchers line for line, in any order', () => {
    const now = [line('1121', '400.00', '0.00'), line('1111', '0.00', '400.00', 'Kaveri Mills')];
    expect(sameLines(now, [...now].reverse())).toBe(true);
    // A different bank account, amount, party or an extra line is a change.
    expect(sameLines(now, [line('1122', '400.00', '0.00'), now[1]])).toBe(false);
    expect(sameLines(now, [line('1121', '401.00', '0.00'), now[1]])).toBe(false);
    expect(sameLines(now, [now[0], line('1111', '0.00', '400.00', 'Lotus Traders')])).toBe(false);
    expect(sameLines(now, [...now, line('5212', '0.00', '0.00')])).toBe(false);
    expect(sameLines([], [])).toBe(true);
  });
});
