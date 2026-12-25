import { parseDay } from '../payroll/pay-lines';
import { accountChanges, accountOn, accountState, isSameAccount, nextStep, recordAccounts, type AccountLine, type BankRecord, type Sealed } from './bank-accounts';

const TODAY = parseDay('2027-02-01');
const [A, B] = ['500011112222', '600033334444'];
/** A stand-in for a sealed number. With another `key` it is another seal of the same number. */
const sealed = (number: string, key = 'k1'): Sealed => ({ hint: number.slice(-4), kekId: key, wrappedKey: `${key} wrapped`, ciphertext: `${number} ${key}` });
const open = ({ ciphertext }: Sealed) => ciphertext.split(' ')[0];
const withoutKey = () => { throw new Error('This server has no key'); };
/** A server that has the key k2 and not k1 any more. */
const withK2 = (seal: Sealed) => (seal.kekId === 'k2' ? open(seal) : withoutKey());

let seq = 0;
const line = (more: Partial<AccountLine>): AccountLine =>
  ({ id: `line ${++seq}`, way: 'BANK', validFrom: null, holder: null, ifsc: null, upiId: null, sealed: null, applied: true, enteredAt: new Date('2026-12-25T09:30:00Z'), ...more });
const bank = (number: string, more: Partial<AccountLine> = {}) => line({ holder: 'Asha', ifsc: 'HDFC0000123', sealed: sealed(number), ...more });
const upi = (upiId: string, more: Partial<AccountLine> = {}) => line({ way: 'UPI', upiId, ...more });

/** Asha's record with account A, unless a test says otherwise. */
const record = (more: Partial<BankRecord> = {}) =>
  recordAccounts({ bankAccountName: 'Asha', bankAccountNumber: null, bankIfsc: 'HDFC0000123', upiId: null, secrets: [{ kind: 'BANK_ACCOUNT', ...sealed(A) }], ...more });
const NOTHING_SAVED = { bankAccountName: null, bankIfsc: null, secrets: [] };

describe('the account that counts on a day', () => {
  it('is the one with the newest first day up to it', () => {
    const [always, february] = [bank(A), bank(B, { validFrom: TODAY })];
    for (const lines of [[always, february], [february, always]]) {
      expect(accountOn(lines, 'BANK', parseDay('2027-01-31'))).toBe(always);
      expect(accountOn(lines, 'BANK', TODAY)).toBe(february);
    }
    expect(accountOn([february], 'BANK', parseDay('2027-01-31'))).toBeNull();
  });

  it('is of two from the same day the one entered last', () => {
    const [first, second] = [bank(A, { validFrom: TODAY }), bank(B, { validFrom: TODAY, enteredAt: new Date('2026-12-25T09:30:01Z') })];
    for (const lines of [[first, second], [second, first]]) expect(accountOn(lines, 'BANK', TODAY)).toBe(second);
  });

  it('is looked for in the lines of its own way', () => {
    const [account, upiId] = [bank(A), upi('asha@bank', { validFrom: TODAY })];
    expect([accountOn([account, upiId], 'BANK', TODAY), accountOn([account, upiId], 'UPI', TODAY)]).toEqual([account, upiId]);
    expect(accountOn([account], 'UPI', TODAY)).toBeNull();
  });
});

it('a line is what holds today, what comes, or what is over, each way for itself', () => {
  const lines = [bank(A), bank(B, { validFrom: TODAY }), bank(A, { validFrom: parseDay('2027-02-02'), applied: false }), upi('asha@bank')];
  expect(lines.map((one) => accountState(lines, one, TODAY))).toEqual(['PAST', 'CURRENT', 'COMING', 'CURRENT']);
});

describe('what another account changes, for the history', () => {
  const [MASK_A, MASK_B] = ['•••• 2222', '•••• 4444'];

  it('is each field that differs, the number by its end', () => {
    expect(accountChanges(bank(A), bank(B, { ifsc: 'ICIC0000456' }), open)).toEqual([
      { field: 'bankAccountNumber', from: MASK_A, to: MASK_B }, { field: 'bankIfsc', from: 'HDFC0000123', to: 'ICIC0000456' },
    ]);
    expect(accountChanges(null, bank(A), open)).toEqual([
      { field: 'bankAccountName', from: null, to: 'Asha' }, { field: 'bankAccountNumber', from: null, to: MASK_A }, { field: 'bankIfsc', from: null, to: 'HDFC0000123' },
    ]);
    expect(accountChanges(upi('asha@bank'), null, open)).toEqual([{ field: 'upiId', from: 'asha@bank', to: null }]);
  });

  it('names a number that ends like the one before, and one that nobody can compare any more', () => {
    expect(accountChanges(bank(A), bank('999911112222'), open)).toEqual([{ field: 'bankAccountNumber', from: MASK_A, to: MASK_A }]);
    expect(accountChanges(bank(A), bank(A, { sealed: sealed(A, 'k2') }), withK2)).toEqual([{ field: 'bankAccountNumber', from: MASK_A, to: MASK_A }]);
  });

  it('is nothing for the same account behind another seal, and for none after none', () => {
    expect(accountChanges(bank(A), bank(A, { sealed: sealed(A, 'k2') }), open)).toEqual([]);
    expect(accountChanges(null, line({}), open)).toEqual([]);
  });
});

describe('what the record says', () => {
  it('is the account and the UPI ID apart, an empty text being none, and only the sealed account number', () => {
    const secrets: BankRecord['secrets'] = [{ kind: 'PAN', ...sealed('ABCDE1234F') }, { kind: 'BANK_ACCOUNT', ...sealed(A) }];
    expect(record({ secrets, upiId: 'asha@bank' })).toEqual({
      BANK: { holder: 'Asha', ifsc: 'HDFC0000123', upiId: null, sealed: sealed(A) },
      UPI: { holder: null, ifsc: null, upiId: 'asha@bank', sealed: null },
    });
    const none = { holder: null, ifsc: null, upiId: null, sealed: null };
    expect(record({ bankAccountName: '', bankAccountNumber: '', bankIfsc: '', upiId: '', secrets: secrets.slice(0, 1) })).toEqual({ BANK: none, UPI: none });
  });

  it('is not known for the account while its number is still in the plain column', () => {
    expect(record({ bankAccountNumber: B, upiId: 'asha@bank' })).toEqual({ BANK: null, UPI: expect.objectContaining({ upiId: 'asha@bank' }) });
  });
});

describe('the same account', () => {
  it('has the same holder, IFSC code, UPI ID and number, whatever its seal', () => {
    expect(isSameAccount(bank(A), bank(A), withoutKey)).toBe(true);
    expect(isSameAccount(bank(A), bank(A, { sealed: sealed(A, 'k2') }), open)).toBe(true);
    expect(isSameAccount(bank(A), bank(B), open)).toBe(false);
  });

  it('is told of a UPI ID without any key', () => {
    expect(isSameAccount(upi('asha@bank'), upi('asha@bank'), withoutKey)).toBe(true);
    expect(isSameAccount(upi('asha@bank'), upi('asha@other'), withoutKey)).toBe(false);
  });

  it('is told without a key where the number does not decide', () => {
    for (const other of [bank(B, { holder: 'Asha R' }), bank(B, { ifsc: 'ICIC0000456' }), bank(B, { sealed: null })]) {
      expect([isSameAccount(bank(A), other, withoutKey), isSameAccount(other, bank(A), withoutKey)]).toEqual([false, false]);
    }
  });

  it('is not known when the number of the record cannot be opened', () => {
    expect(isSameAccount(bank(A), bank(B), withoutKey)).toBeNull();
    expect(isSameAccount(bank(A, { sealed: sealed(A, 'k2') }), bank(A), withK2)).toBeNull();
  });

  it('is not in a line whose number cannot be opened while that of the record can', () => {
    for (const number of [A, B]) expect(isSameAccount(bank(A), bank(number, { sealed: sealed(number, 'k2') }), withK2)).toBe(false);
  });
});

describe('what brings the lines and the record together', () => {
  const step = (lines: AccountLine[], says = record(), opener = open) => nextStep(lines, 'BANK', says.BANK, TODAY, opener);

  it('a line whose day has come goes into the record, whatever that says', () => {
    const february = bank(B, { validFrom: TODAY, applied: false });
    for (const says of [record(), record(NOTHING_SAVED), record({ bankAccountNumber: A })]) {
      expect(step([bank(A), february], says, withoutKey)).toEqual({ do: 'COPY', line: february });
    }
  });

  it('a line that has not started changes nothing yet', () => {
    expect(step([bank(A), bank(B, { validFrom: parseDay('2027-02-02'), applied: false })])).toEqual({ do: 'NOTHING' });
  });

  it('nothing happens for a day that is over: the record already has the line of a later one', () => {
    const [today, tomorrow] = [bank(A, { validFrom: TODAY }), bank(B, { validFrom: parseDay('2027-02-02') })];
    const says = record({ secrets: [{ kind: 'BANK_ACCOUNT', ...sealed(B) }] });
    expect(step([today, tomorrow], says)).toEqual({ do: 'NOTHING' });
    expect(step([today, { ...tomorrow, applied: false }], says)).toEqual({ do: 'ADD' });
  });

  it('another account in the record than in a line that reached it becomes a line: an older server wrote it', () => {
    for (const lines of [[bank(A), bank(B, { validFrom: TODAY })], [bank(A, { holder: 'Asha R' })], []]) expect(step(lines)).toEqual({ do: 'ADD' });
    expect(step([bank(A)], record(NOTHING_SAVED))).toEqual({ do: 'ADD' });
  });

  it('the same account changes nothing, and neither does none', () => {
    expect(step([bank(A)])).toEqual({ do: 'NOTHING' });
    const empty = record({ bankAccountName: '', bankAccountNumber: '', bankIfsc: '', upiId: '', secrets: [] });
    for (const lines of [[], [line({ validFrom: TODAY })]]) expect(step(lines, empty)).toEqual({ do: 'NOTHING' });
  });

  it('the same number behind another seal is no other account: the line only gets the seal of the record', () => {
    const before = bank(A, { sealed: sealed(A, 'k2') });
    expect(step([before])).toEqual({ do: 'SEAL', line: before });
  });

  it('a line whose number is lost is followed by one line with the account in the record, also when that has the same number', () => {
    for (const number of [A, B]) {
      const says = record({ secrets: [{ kind: 'BANK_ACCOUNT', ...sealed(number, 'k2') }] });
      expect(step([bank(A)], says, withK2)).toEqual({ do: 'ADD' });
      expect(step([bank(A), bank(number, { validFrom: TODAY, sealed: sealed(number, 'k2') })], says, withK2)).toEqual({ do: 'NOTHING' });
    }
  });

  it('nothing happens while the number of the record cannot be opened, or is still in the plain column', () => {
    expect(step([bank(B)], record(), withoutKey)).toEqual({ do: 'NOTHING' });
    expect(step([bank(B, { sealed: sealed(B, 'k2') })], record(), withK2)).toEqual({ do: 'NOTHING' });
    expect(step([bank(B)], record({ bankAccountNumber: A }))).toEqual({ do: 'NOTHING' });
  });

  it('a UPI ID goes the same way on its own, also while the account cannot be told', () => {
    const { UPI } = record({ bankAccountNumber: A, upiId: 'asha@bank' });
    const coming = upi('asha@new', { validFrom: TODAY, applied: false });
    const steps = [[upi('asha@bank')], [upi('asha@other')], [], [upi('asha@bank'), coming]].map((lines) => nextStep([bank(B), ...lines], 'UPI', UPI, TODAY, withoutKey));
    expect(steps).toEqual([{ do: 'NOTHING' }, { do: 'ADD' }, { do: 'ADD' }, { do: 'COPY', line: coming }]);
  });
});
