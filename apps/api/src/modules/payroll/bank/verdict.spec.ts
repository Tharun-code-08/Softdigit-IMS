import type { BankAnswer, BankAnswerStatus } from './connector';
import { verdictOf } from './verdict';

const answer = (status: BankAnswerStatus, entryId: string = status): BankAnswer => ({ entryId, status });
const is = (answers: BankAnswer[], old: string[] = []) => verdictOf(answers, new Set(old)).is;

describe('what the bank holds under one reference', () => {
  it('is paid although a later instruction was rejected as a duplicate', () => {
    expect(is([answer('PAID'), answer('REJECTED')])).toBe('PAID');
    expect(is([answer('DUPLICATE'), answer('PAID')])).toBe('PAID');
  });

  it('is returned once any instruction came back', () => expect(is([answer('PAID'), answer('RETURNED')])).toBe('RETURNED'));

  it('is rejected only while nothing else of it can still pay', () => {
    expect(is([answer('REJECTED')])).toBe('REJECTED');
    expect(is([answer('ACCEPTED'), answer('REJECTED')])).toBe('AT_BANK');
    expect(is([answer('AWAITING_APPROVAL'), answer('REJECTED')])).toBe('AWAITING_APPROVAL');
  });

  it('is not rejected by what rejected an earlier attempt', () => {
    expect(is([answer('REJECTED', 'first')], ['first'])).toBe('NOT_KNOWN');
    expect(is([answer('REJECTED', 'first'), answer('ACCEPTED')], ['first'])).toBe('AT_BANK');
    expect(is([answer('REJECTED', 'first'), answer('REJECTED', 'second')], ['first'])).toBe('REJECTED');
  });

  it('stays with the bank for a duplicate or a code that nobody knows', () => {
    expect(is([answer('DUPLICATE')])).toBe('AT_BANK');
    expect(is([answer('UNKNOWN')])).toBe('AT_BANK');
  });

  it('is not known when the bank holds nothing', () => expect(is([])).toBe('NOT_KNOWN'));
});
