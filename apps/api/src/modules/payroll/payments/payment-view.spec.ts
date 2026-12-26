import { type HrPaymentState, Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import type { AccountLine, Sealed } from '../../employees/bank-accounts';
import { parseDay } from '../pay-lines';
import { assertNotInFile, fileChanges, type NamedLine } from './payment-store';
import { type AboutAccounts, goneFrom, isTheirs, readerOf, shownPayment } from './payment-view';

const D = (amount: string) => new Prisma.Decimal(amount);
const RIGHTS = ['payroll:read', 'payroll:manage', 'employee:private'];
const login = (more: Partial<RequestUser> = {}): RequestUser => ({ id: 'meena', email: 'm@x.test', role: RoleName.SALES, shopId: null, companyId: 'c1', tenantShopIds: [], permissions: RIGHTS, isHr: true, ...more });
const OWNER = login({ id: 'suganya', role: RoleName.OWNER, isHr: false });
const APPROVED = { status: 'APPROVED', netTotal: D('9000.00') } as const;
const [due, today, reviewedAt] = [parseDay('2027-02-05'), parseDay('2027-02-04'), new Date('2027-02-02T06:30:00Z')];

const FILE = { id: 'f1', no: 1, ownerOnly: false };
const OWN_FILE = { id: 'o1', no: 1, ownerOnly: true };
const person = (more: Partial<NamedLine['employee']> = {}): NamedLine['employee'] => ({ id: 'asha', name: 'Asha Rao', employeeCode: 'E-1', userId: null, payHiddenAt: null, staffLogin: null, ...more });
const line = (more: Partial<NamedLine> = {}): NamedLine => ({
  id: 'p1', companyId: 'c1', runId: 'r1', employeeId: 'asha', amount: D('9000'), state: 'OPEN', how: null, paidOn: null, reference: null, bankAccountId: null, booksAccountId: null, fileId: null, undoneOn: null, reason: null,
  changedById: 'x', changedAt: today, createdAt: today, employee: person(), file: null, ...more,
});
const inFile = (file: NamedLine['file'], more: Partial<NamedLine> = {}) => line({ fileId: file!.id, file, bankAccountId: 'a', ...more });
const account = (id: string, from: string | null, more: Partial<AccountLine> = {}): AccountLine => ({
  id, way: 'BANK', validFrom: from ? parseDay(from) : null, applied: true, enteredAt: new Date('2026-01-01'), holder: 'Asha Rao', ifsc: 'HDFC0000123', upiId: null, sealed: { hint: '6789' } as Sealed, ...more,
});
const about = (more: Partial<AboutAccounts> = {}): AboutAccounts => ({ accounts: [account('a', null)], today, reviewed: { at: reviewedAt, on: parseDay('2027-02-02'), due }, cameBackFrom: null, ...more });
const see = (one: NamedLine, user = login(), accounts = about(), files = [{ id: 'f1', employeeIds: ['asha'] }]) => shownPayment(one, readerOf(user, APPROVED, [one]), files, accounts);

describe('what somebody may do about the payments of a run', () => {
  const may = (user: RequestUser, status: 'DRAFT' | 'REVIEW' | 'APPROVED' | 'PAID' = 'APPROVED', states: HrPaymentState[] = ['OPEN']) => {
    const { mayRecord, mayMakeFile, seesAccounts } = readerOf(user, { ...APPROVED, status }, states.map((state) => ({ state })));
    return [mayRecord, mayMakeFile, seesAccounts];
  };

  it('follows the rights and the state of the run', () => {
    expect([may(OWNER), may(login())]).toEqual([[true, true, true], [true, true, true]]);
    expect(may(login({ permissions: ['payroll:read', 'payroll:manage'] }))).toEqual([true, false, false]);
    expect(may(login({ permissions: ['payroll:read'] }))).toEqual([false, false, false]);
    for (const mark of [{ apiKeyId: 'k' }, { supportSessionId: 's' }]) expect(may(login(mark))).toEqual([false, false, true]);
    // A paid run is only opened again.
    expect([may(OWNER, 'PAID', ['PAID']), may(OWNER, 'REVIEW'), may(OWNER, 'DRAFT', ['MISTAKE'])]).toEqual([[true, false, true], [false, false, true], [false, false, true]]);
    // Approved before there were payments.
    expect(may(OWNER, 'APPROVED', [])).toEqual([false, false, true]);
  });

  it('nobody but the Owner changes the own one, by whichever way it is theirs, but it may stand in a first file', () => {
    const own = [person({ userId: 'meena' }), person({ staffLogin: { userId: 'meena' } })];
    for (const employee of own) {
      expect(isTheirs(login(), employee)).toBe(true);
      expect(see(line({ employee }))).toMatchObject({ isOwn: true, mayChange: false, mayPutInFile: true });
      expect(see(inFile(FILE, { employee }))).toMatchObject({ isOwn: true, mayChange: false, mayPutInFile: false });
      expect(isTheirs({ ...OWNER, id: 'meena' }, employee)).toBe(false);
    }
    expect(isTheirs(login({ ownEmployeeId: 'asha' }), person())).toBe(true);
    expect(isTheirs(login(), person({ userId: 'another', staffLogin: { userId: null } }))).toBe(false);
  });

  it('others are told of no file of the Owner, and leave whoever stands in it to the Owner', () => {
    const sentence = 'The Owner has made a bank file with this person, so the Owner goes on with this payment.';
    const paid = inFile(OWN_FILE, { state: 'PAID', how: 'BANK', paidOn: today, reference: 'N1' });
    for (const one of [inFile(OWN_FILE), paid]) {
      for (const user of [login(), { ...OWNER, supportSessionId: 's' }]) {
        expect(see(one, user, about(), [])).toMatchObject({ mayChange: false, mayPutInFile: false, fileId: null, inFiles: [], account: null, other: sentence });
      }
      // Also without the right to see accounts.
      expect(see(one, login({ permissions: ['payroll:read', 'payroll:manage'] }), about({ accounts: [] }), []).other).toBe(sentence);
      expect(see(one, OWNER, about(), [{ id: 'o1', employeeIds: ['asha'] }])).toMatchObject({ mayChange: true, fileId: 'o1', inFiles: ['o1'], account: { id: 'a', ending: '6789' }, other: null });
    }
  });

  it('only the Owner is told whose pay is hidden, and only the Owner and HR read why', () => {
    const held = line({ state: 'HELD', reason: 'Keys', employee: person({ payHiddenAt: today }) });
    expect(see(held, OWNER)).toMatchObject({ isHidden: true, reason: 'Keys', mayChange: true, mayPutInFile: false });
    expect([see(line({ state: 'HELD', reason: 'Keys' })).reason, see(line({ state: 'HELD', reason: 'Keys' }), login({ isHr: false })).reason]).toEqual(['Keys', null]);
  });
});

describe('where the money goes', () => {
  it('is told of an open payment by the account of today, and beside it that of the file', () => {
    const other = account('b', '2027-02-04', { sealed: { hint: '4444' } as Sealed });
    expect(see(line())).toMatchObject({ account: null, accountNow: { id: 'a', holder: 'Asha Rao', ending: '6789', ifsc: 'HDFC0000123' }, upi: null, problem: null, other: null });
    expect(see(inFile(FILE), login(), about({ accounts: [account('a', null), other], reviewed: null }))).toMatchObject({
      account: { id: 'a', ending: '6789' }, accountNow: { id: 'b', ending: '4444' }, other: 'Another account counts now than in file 1.', fileId: 'f1',
    });
  });

  it('says when another account counts than at the review, and when the last payment to it came back', () => {
    // Entered after the review.
    const later = account('b', '2027-02-03', { enteredAt: new Date('2027-02-03T06:00:00Z') });
    expect(see(line(), login(), about({ accounts: [account('a', null), later] })).other).toBe('Not the bank account that the review was about.');
    const upi = account('u', '2027-02-03', { way: 'UPI', upiId: 'asha@bank', sealed: null, holder: null, ifsc: null, enteredAt: new Date('2027-02-03T06:00:00Z') });
    expect(see(line(), login(), about({ accounts: [account('a', null), upi] }))).toMatchObject({ upi: 'asha@bank', other: 'Not the UPI ID that the review was about.' });
    expect(see(line(), login(), about({ cameBackFrom: 'a' })).other).toBe('The last payment to this account came back.');
    expect(see(line(), login(), about({ cameBackFrom: 'z' })).other).toBeNull();
  });

  it('is the one used once it was paid, and nobody hears of accounts without the right', () => {
    const paid = line({ state: 'PAID', how: 'BANK', paidOn: today, reference: 'N1', bankAccountId: 'a' });
    expect(see(paid)).toMatchObject({ account: { id: 'a' }, accountNow: null, problem: null, other: null, paidOn: '2027-02-04' });
    const blind = login({ permissions: ['payroll:read', 'payroll:manage'] });
    expect(see(line(), blind, about({ accounts: [] }))).toMatchObject({ account: null, accountNow: null, upi: null, problem: null, other: null, mayChange: true, mayPutInFile: false });
    expect(see(line(), login(), about({ accounts: [] }))).toMatchObject({ accountNow: null, problem: 'Asha Rao has no bank account here.' });
    // A line without anything says that there is none from its day.
    const none = account('n', '2027-02-01', { holder: null, ifsc: null, sealed: null });
    expect(see(line(), login(), about({ accounts: [account('a', null), none] }))).toMatchObject({ accountNow: null, problem: 'Asha Rao has no bank account here.' });
  });
});

it('a file does not pay whoever has left it, and still holds somebody after a mistake', () => {
  const file = { id: 'f1', employeeIds: ['asha', 'bala'] };
  const at = (employeeId: string, state: HrPaymentState, fileId: string | null) => ({ employeeId, state, fileId });
  expect(goneFrom(file, [at('asha', 'OPEN', 'f1'), at('bala', 'PAID', 'f1')])).toBe(0);
  expect(goneFrom(file, [at('asha', 'MISTAKE', 'f1'), at('asha', 'OPEN', 'f1'), at('bala', 'CAME_BACK', 'f1'), at('bala', 'OPEN', null)])).toBe(0);
  expect(goneFrom(file, [at('asha', 'MISTAKE', 'f1'), at('asha', 'PAID', null), at('bala', 'OPEN', 'f2')])).toBe(2);
  expect(goneFrom(file, [])).toBe(2);
});

describe('leaving a file', () => {
  const refusal = (work: () => unknown) => {
    try {
      return work();
    } catch (error) {
      return (error as { getResponse: () => object }).getResponse();
    }
  };
  const [asha, bala] = [inFile(FILE), inFile(OWN_FILE, { employeeId: 'bala', employee: person({ id: 'bala', name: 'Bala Kumar' }) })];

  it('needs the word of somebody about exactly these files', () => {
    expect(refusal(() => assertNotInFile([asha, line()], null, []))).toEqual({
      code: 'IN_A_FILE', message: 'Asha Rao stands in file 1. If the bank did not pay them from it, and will not, say so first.', details: { files: [{ id: 'f1', no: 1 }], people: ['Asha Rao'] },
    });
    expect(refusal(() => assertNotInFile([asha, bala], null, ['f1']))).toMatchObject({ message: expect.stringContaining('Asha Rao and Bala Kumar stand in file 1 and your own file 1.') });
    expect(assertNotInFile([asha, bala], null, ['o1', 'F1'])).toEqual([FILE, OWN_FILE]);
    expect(assertNotInFile([asha], 'f1', [])).toEqual([]);
    // Nobody here stands in a file, so the page was another one.
    expect(refusal(() => assertNotInFile([line()], null, ['f1']))).toMatchObject({ code: 'PAYMENTS_CHANGED' });
  });

  it('is kept in the history, with the files of the Owner apart', () => {
    expect(fileChanges('notPaidBy', [{ no: 10, ownerOnly: false }, { no: 2, ownerOnly: false }, OWN_FILE])).toEqual([{ field: 'notPaidBy', to: '2, 10' }, { field: 'notPaidByOwn', to: '1' }]);
    expect([fileChanges('file', [FILE]), fileChanges('file', [])]).toEqual([[{ field: 'file', to: '1' }], []]);
  });
});
