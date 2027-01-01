import { describe, expect, it } from 'vitest';
import { confirmTyped, requestedWords, toDeletionStatus } from './account-deletion';

const answer = {
  request: null,
  available: true,
  unavailableReason: null,
  scope: 'WORKSPACE',
  closes: ['Asha Traders'],
  leaves: [],
  stepUpRequired: true,
  confirmWord: 'DELETE',
  waitDays: 30,
  whatHappens: ['One', 'Two'],
  whatIsKept: ['Bills'],
};

describe('asking for the account to be deleted', () => {
  it('keeps what the server says, as given', () => {
    expect(toDeletionStatus(answer)).toMatchObject({ available: true, closes: ['Asha Traders'], whatHappens: ['One', 'Two'], whatIsKept: ['Bills'], stepUpRequired: true });
    expect(toDeletionStatus({})).toBeNull();
    expect(toDeletionStatus(null)).toBeNull();
  });

  it('reads a request that waits', () => {
    const status = toDeletionStatus({ ...answer, request: { scope: 'LOGIN', requestedAt: '2027-01-02T10:00:00Z', dueAt: '2027-02-01T10:00:00Z', cancellable: true } });
    expect(status?.request).toMatchObject({ scope: 'LOGIN', cancellable: true });
    expect(requestedWords(status!.request!)).toBe('Your account will be deleted on 1 February 2027. You asked on 2 January 2027.');
  });

  it('wants the confirm word typed', () => {
    expect(confirmTyped(' delete ', 'DELETE')).toBe(true);
    expect(confirmTyped('DELET', 'DELETE')).toBe(false);
    expect(confirmTyped('', 'DELETE')).toBe(false);
  });
});
