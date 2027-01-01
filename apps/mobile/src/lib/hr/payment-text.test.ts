import { describe, expect, it } from 'vitest';
import {
  accountText, besideFile, canTick, checkText, chosenOf, countText, exportNameOf, fileName, filesOf, filesSummary, goneText, groupsOf, inNewFile, isOtherAccount, isSaid, madeLines, madeText, markInName, namesApart, nextFileNo, noEntryText, notPaidText, openLines,
  paymentChips, paymentOrderOf, paymentRows, paymentShowOf, paymentsSummary, savedNameOf, stepsOf, toCheck, togetherOf, whyNoFile, type MayPay,
} from './payment-text';
import { allPayslipsName } from './payslip-text';
import { account, approved, bankFile, payment, payments } from './run-fixtures';

const ALL: MayPay = { mayRecord: true, mayMakeFile: true };
const asha = payment('1', 'Asha Rao');
const bala = payment('2', 'Bala Kumar', { amount: '7598.00' });
const inFile = (one: typeof asha, no = 1) => ({ ...one, fileId: `f${no}`, inFiles: [`f${no}`], account: one.accountNow });
const texts = (lines: readonly { text: string }[]) => lines.map(({ text }) => text);

describe('amounts of payments', () => {
  it('are added up in paise, as the server compares them', () => {
    expect([togetherOf([{ amount: '0.10' }, { amount: '0.20' }, { amount: '18866.34' }]), togetherOf([]), countText([asha, bala])]).toEqual(['18866.64', '0.00', '2 people, ₹16,598']);
  });
});

describe('the bank files that people still stand in', () => {
  it('are each asked about once, but for the one that has just paid them', () => {
    const some = [inFile(asha), inFile(bala), { ...inFile(payment('3', 'Devi Nair'), 2), state: 'PAID' as const }, payment('4', 'Kiran'), inFile(payment('5', 'Meena'), 3)];
    expect(filesOf(some)).toEqual([{ id: 'f1', names: ['Asha Rao', 'Bala Kumar'] }, { id: 'f3', names: ['Meena'] }]);
    expect(filesOf(some, 'f1').map(({ id }) => id)).toEqual(['f3']);
    expect([isSaid(filesOf(some), ['f1']), isSaid(filesOf(some), ['f3', 'f9', 'f1']), isSaid([], [])]).toEqual([false, true, true]);
  });

  it('have names of their own for the Owner, and a number each', () => {
    const files = [bankFile(1), bankFile(1, { id: 'own', own: true }), bankFile(3)];
    expect(['f1', 'own', 'f9'].map((id) => fileName(files, id))).toEqual(['file 1', 'your own file 1', 'another file']);
    expect([nextFileNo(files, false), nextFileNo(files, true), nextFileNo([], false)]).toEqual([4, 2, 1]);
  });

  it('name at most five people', () => {
    const text = (count: number) => notPaidText(['A', 'B', 'C', 'D', 'E', 'F', 'G'].slice(0, count), 'file 1').split(' from ')[0];
    expect([text(1), text(2), text(7)]).toEqual(['The bank did not pay A', 'The bank did not pay A and B', 'The bank did not pay A, B, C, D, E and 2 more']);
  });

  it('say who made them, and who is not paid by them any more', () => {
    expect(madeText(bankFile(1))).toBe('File 1, Excel, made by Meena Iyer, 4 Feb 2027, 10:14. 2 people, ₹16,598.');
    // Somebody whose pay is hidden stands in it: nobody else learns how many they are.
    expect(madeText(bankFile(2, { own: true, format: 'csv', people: null, total: null }))).toBe('Your own file 2, CSV, made by Meena Iyer, 4 Feb 2027, 10:14.');
    expect([goneText({ gone: 0 }), goneText({ gone: 1 }), goneText({ gone: 2 })]).toEqual([
      null, '1 of these people is not paid by this file any more. If it was not uploaded yet, do not upload it.', '2 of these people are not paid by this file any more. If it was not uploaded yet, do not upload it.',
    ]);
    expect([filesSummary([bankFile(1)]), filesSummary([bankFile(2), bankFile(1, { gone: 1 })]), filesSummary([bankFile(2, { gone: 1 }), bankFile(1, { gone: 1 })])]).toEqual([
      'Nobody is marked as paid by a file alone.', 'File 1 does not pay everybody any more.', 'File 2 and file 1 do not pay everybody any more.',
    ]);
  });

  it('are called apart when the name of the server cannot be read', () => {
    const run = { id: 'run1-2', month: '2027-01' };
    expect([savedNameOf(run, { no: 1, own: false, format: 'xlsx' }), savedNameOf({ ...run, type: 'LEAVER' }, { no: 2, own: true, format: 'csv' })]).toEqual(['salaries-2027-01-file-1.xlsx', 'salaries-2027-01-leaver-run1-own-file-2.csv']);
    expect([exportNameOf(run, true), exportNameOf({ ...run, hiddenSinceCount: 1 }, true), exportNameOf({ ...run, hiddenSinceCount: 1 }, false), exportNameOf({ ...run, type: 'EXTRA', ownerOnly: true }, true)]).toEqual([
      'payroll-2027-01.csv', 'payroll-2027-01-with-hidden-pay.csv', 'payroll-2027-01.csv', 'payroll-2027-01-extra-run1-own.csv',
    ]);
    // All payslips of a run too: that of HR, the Owner's own and the run of a leaver are in one month.
    const zips = [run, { ...run, ownerOnly: true }, { ...run, hiddenSinceCount: 2 }, { ...run, type: 'LEAVER' as const }].map((one) => allPayslipsName(one.month, markInName(one, true)));
    expect(zips).toEqual(['payslips-2027-01.zip', 'payslips-2027-01-own.zip', 'payslips-2027-01-with-hidden-pay.zip', 'payslips-2027-01-leaver-run1.zip']);
  });
});

describe('a new bank file', () => {
  const devi = payment('4', 'Devi Nair', { accountNow: null, problem: 'Devi Nair has no bank account here.' });

  it('leaves out who cannot stand in it, and says why', () => {
    const { lines, without } = inNewFile([asha, bala, devi], { group: null, refused: [{ employeeId: '2', name: 'Bala Kumar', text: 'The account number of Bala Kumar cannot be read.' }] });
    expect(lines.map(({ id }) => id)).toEqual(['1']);
    expect(without).toEqual([{ employeeId: '2', name: 'Bala Kumar', text: 'The account number of Bala Kumar cannot be read.' }, { employeeId: '4', name: 'Devi Nair', text: 'Devi Nair has no bank account here.' }]);
    expect(inNewFile([{ ...asha, accountNow: null }], { group: null, refused: [] }).without[0].text).toBe('There is no bank account to use.');
  });

  it('is either for people whose pay is hidden or for the others, but in the run of the Owner alone', () => {
    const mixed = [asha, { ...bala, isHidden: true }];
    expect([groupsOf(mixed, false), groupsOf(mixed, true).isMixed, groupsOf([mixed[1]], false).isMixed]).toEqual([{ isMixed: true, shown: 1, hidden: 1 }, false, false]);
    const ids = (group: 'SHOWN' | 'HIDDEN' | '' | null) => inNewFile(mixed, { group, refused: [] }).lines.map(({ id }) => id);
    expect([ids(''), ids('SHOWN'), ids('HIDDEN'), ids(null)]).toEqual([[], ['1'], ['2'], ['1', '2']]);
  });

  it('asks about an account that is another one than somebody may think', () => {
    const moved = { ...inFile(asha), accountNow: account('new', '4321') };
    const reviewed = { ...bala, other: 'Not the bank account that the review was about.' };
    expect([isOtherAccount(asha), isOtherAccount(inFile(asha)), isOtherAccount(moved)]).toEqual([false, false, true]);
    expect(toCheck([asha, moved, reviewed]).map(({ id }) => id)).toEqual(['1', '2']);
    expect(checkText(moved, [bankFile(1)])).toBe('File 1 pays to the account ending 6781, HDFC0000123. This one pays to the account ending 4321, HDFC0000123.');
    expect(checkText(reviewed, [])).toBe('Not the bank account that the review was about.');
    expect(accountText(account('a'))).toBe('ending 6781, HDFC0000123');
  });

  it('says what comes first', () => {
    const now = { group: null, lines: [asha], isSaid: true, hasAsked: false };
    expect([whyNoFile({ ...now, group: '' }), whyNoFile({ ...now, lines: [] }), whyNoFile({ ...now, isSaid: false }), whyNoFile({ ...now, lines: [{ ...asha, other: 'x' }] }), whyNoFile({ ...now, lines: [{ ...asha, other: 'x' }], hasAsked: true }), whyNoFile(now)]).toEqual([
      'Choose the people first.', 'Nobody can stand in the file.', 'Say first what the bank did with the file.', 'Check the accounts first.', '', '',
    ]);
  });
});

describe('beside a file that was just made', () => {
  const made = (no: number, lines = [bala]) => ({ no, own: false, lines });

  it('no other one with the same people may be uploaded', () => {
    expect(besideFile(made(2, [inFile(asha), bala]), [bankFile(2), bankFile(1, { gone: 1 })])).toEqual({ same: [{ id: 'f1', names: ['Asha Rao'] }], old: [], isApart: false });
  });

  it('each one has to be uploaded when nobody stands in two', () => {
    expect(besideFile(made(2), [bankFile(2), bankFile(1)])).toEqual({ same: [], old: [], isApart: true });
    expect(besideFile(made(1), [bankFile(1)]).isApart).toBe(false);
  });

  it('nothing is said about the others by a list from before it, or of a file with somebody hidden in it', () => {
    expect(besideFile(made(2), [bankFile(1)]).isApart).toBe(false);
    expect(besideFile(made(2), [bankFile(2), bankFile(1, { people: null, total: null })])).toEqual({ same: [], old: [], isApart: false });
    // The Owner's own files are counted apart, so this is not the one that was made.
    expect(besideFile(made(2), [bankFile(2, { own: true }), bankFile(1)]).isApart).toBe(false);
  });

  it('a file that somebody else has left is named', () => {
    expect(besideFile(made(3), [bankFile(3), bankFile(2), bankFile(1, { gone: 1 })])).toEqual({ same: [], old: ['f1'], isApart: false });
  });
});

describe('one payment', () => {
  it('that is still to be paid says where the money goes, and what is wrong with it', () => {
    expect(openLines({ ...asha, upi: 'asha@upi' }, [])).toEqual([{ tone: 'plain', text: 'Ending 6781, HDFC0000123' }, { tone: 'muted', text: 'UPI asha@upi' }]);
    expect(openLines({ ...inFile(asha), accountNow: account('new', '4321'), other: 'Another account counts now than in file 1.' }, [bankFile(1)])).toEqual([
      { tone: 'plain', text: 'Ending 4321, HDFC0000123' }, { tone: 'plain', text: 'Stands in file 1, which pays to the account ending 6781, HDFC0000123' }, { tone: 'warning', text: 'Another account counts now than in file 1.' },
    ]);
    expect(openLines({ ...asha, accountNow: null, problem: 'Asha Rao has no bank account here.' }, [])).toEqual([{ tone: 'problem', text: 'Asha Rao has no bank account here.' }]);
    expect(texts(openLines({ ...asha, bank: { status: 'REJECTED', message: 'Account closed', at: '' } }, []))).toContain('The bank did not pay it: Account closed');
    // Somebody who may not see accounts.
    expect(texts(openLines({ ...asha, accountNow: null, fileId: 'f1' }, [bankFile(1)]))).toEqual(['Stands in file 1']);
  });

  it('that was made says how, when and what came after', () => {
    const paid = { ...inFile(asha), state: 'PAID' as const, how: 'BANK' as const, paidOn: '2027-02-04', reference: 'N1' };
    expect(texts(madeLines(paid, [bankFile(1)]))).toEqual(['By file 1 to the account ending 6781, 4 Feb 2027', 'Reference: N1']);
    expect(texts(madeLines({ ...paid, fileId: null, how: 'UPI', upi: 'asha@upi' }, []))[0]).toBe('UPI to asha@upi, 4 Feb 2027');
    expect(texts(madeLines({ ...paid, fileId: null, how: 'CASH', account: null, reference: null }, []))).toEqual(['Cash, 4 Feb 2027']);
    expect(texts(madeLines({ ...paid, state: 'CAME_BACK', undoneOn: '2027-02-05', reason: 'Account closed' }, [bankFile(1)])).slice(2)).toEqual(['Came back on 5 Feb 2027', 'Account closed']);
    expect(texts(madeLines({ ...paid, state: 'MISTAKE', undoneOn: '2027-02-05' }, [bankFile(1)]))[2]).toBe('Noticed on 5 Feb 2027');
    expect(texts(madeLines({ ...asha, state: 'SENT', account: account('a'), bank: { status: 'AWAITING_APPROVAL', message: null, at: '' } }, []))).toEqual(['To the account ending 6781', "Approve it in your bank's own internet banking."]);
  });

  it('can be held, let go or undone only by whom the server lets, and never while a bank has it', () => {
    const steps = (state: typeof asha.state, more: Partial<typeof asha> = {}, may = ALL) => stepsOf({ ...asha, ...more, state }, may);
    expect([steps('OPEN'), steps('HELD'), steps('PAID'), steps('SENT'), steps('CAME_BACK'), steps('MISTAKE')]).toEqual([['hold'], ['release'], ['CAME_BACK', 'MISTAKE'], [], [], []]);
    expect([steps('OPEN', { mayChange: false }), steps('PAID', {}, { ...ALL, mayRecord: false })]).toEqual([[], []]);
  });
});

describe('the people who are ticked', () => {
  const own = payment('3', 'Chitra', { isOwn: true, mayChange: false });
  const withOwner = payment('5', 'Esha', { mayChange: false, mayPutInFile: false });
  const held = payment('6', 'Farid', { state: 'HELD' });

  it('can only be those with whom something can be done', () => {
    expect([asha, own, withOwner, held].map((one) => canTick(one, ALL))).toEqual([true, true, false, false]);
    expect([canTick(own, { ...ALL, mayMakeFile: false }), canTick(asha, { mayRecord: false, mayMakeFile: false })]).toEqual([false, false]);
  });

  it('are recorded without the own payment, which can still stand in a file', () => {
    const { chosen, toRecord, toFile, words } = chosenOf([asha, own, withOwner, held], new Set(['1', '3', '5', '6', 'gone']), ALL);
    expect([chosen, toRecord, toFile].map((some) => some.map(({ id }) => id))).toEqual([['1', '3'], ['1'], ['1', '3']]);
    expect(words).toBe('2 people, ₹18,000. The Owner records your own payment.');
    expect(chosenOf([asha], new Set(), ALL).words).toBe('Tick the people first.');
  });
});

describe('the list of the payments', () => {
  const paid = payment('7', 'Gita', { state: 'PAID' });
  const check = payment('8', 'Hari', { problem: 'Hari has no bank account here.', accountNow: null });
  const all = [asha, paid, check];
  const ids = (asked: Partial<Parameters<typeof paymentRows>[1]>) => paymentRows(all, { search: '', show: '', ...asked }).map(({ id }) => id);

  it('has whoever is still to be paid first, and can be searched', () => {
    expect([ids({}), ids({ search: ' GITA' }), ids({ search: 'emp-8' }), ids({ show: 'look' }), ids({ show: 'held' })]).toEqual([['to-pay', '1', '8', 'others', '7'], ['7'], ['8'], ['8'], []]);
  });

  it('can stand by the amount, each part for itself', () => {
    const some = [asha, bala, paid, payment('9', 'Indu', { amount: '10000.00' })];
    const order = (by: string) => paymentRows(some, { search: '', show: '', order: paymentOrderOf(by) }).map(({ id }) => id);
    expect([order('most'), order('least'), order('something')]).toEqual([['to-pay', '9', '1', '2', 'others', '7'], ['to-pay', '2', '1', '9', 'others', '7'], ['to-pay', '1', '2', '9', 'others', '7']]);
  });

  it('has a chip only for what is there, and for the one that is open', () => {
    expect(paymentChips(all, '').map(({ label }) => label)).toEqual(['Everybody', 'Still to pay (2)', 'To look at (1)', 'Paid (1)']);
    expect([paymentChips([asha], ''), paymentChips([], '')]).toEqual([[], []]);
    expect(paymentChips([asha], 'held').map(({ label }) => label)).toEqual(['Everybody', 'Still to pay (1)', 'Held']);
    expect([paymentShowOf('paid'), paymentShowOf('other'), paymentShowOf('')]).toEqual(['paid', '', '']);
  });

  it('says how far it is, and of a run with somebody who is with the Owner only what stands in it', () => {
    expect(paymentsSummary(payments({ payments: [...all, payment('9', 'Indu', { state: 'HELD' })], paid: 'PART' }))).toBe('To pay: 2 people, ₹18,000. Paid: 1 person, ₹9,000. Held: 1.');
    expect(paymentsSummary(payments({ payments: [asha, payment('9', 'Indu', { state: 'SENT' })] }))).toBe('To pay: 1 person, ₹9,000. With the bank: 1 person, ₹9,000. Paid: 0 people, ₹0. Held: 0.');
    expect([false, true].map((withOwner) => paymentsSummary(payments({ payments: [paid], paid: 'ALL', withOwner })).split('.')[0])).toEqual(['Everybody is paid', 'Everybody in this list is paid']);
  });

  it('tells two people with the same name apart by their number', () => {
    const [one, other] = [asha.employee, { id: '9', name: 'Asha Rao', employeeCode: 'EMP-9' }];
    expect([namesApart([one], [one, other]), namesApart([one], [one]), namesApart([bala.employee], [one, other])]).toEqual([['Asha Rao (EMP-1)'], ['Asha Rao'], ['Bala Kumar']]);
  });
});

it('a run that the books do not have says why, and what to do', () => {
  const books = { state: 'NO_ENTRY', day: '2027-01-31', mustKnow: null, mayApproveAgain: true } as const;
  expect(noEntryText(approved({ books }), '2027-02-01')).toBe('The books do not have this run, because its month ended before they started. If the salaries do not stand there, the Owner can send the run back and approve it again.');
  expect(noEntryText(approved({ books: { ...books, mayApproveAgain: false } }), '2027-01-01')).toBe('The books do not have this run, because it was approved before they were in use. If the salaries do not stand there, ask your accountant to enter them first.');
  expect(noEntryText(approved({ books, type: 'LEAVER' }), '2027-02-01')).toContain('because the last working day was before they started.');
});
