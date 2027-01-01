import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { inBooks, payment, pfDue, pfFile, taxDue } from './due-fixtures';
import {
  askedDues, DUE_ID, DUE_STATUS, DUE_WORDS, dueLines, dueName, dueRow, dueSteps, fileName, kindsIn, listsOf, madeFileText, madeFileTitle, notesAfter, notesBefore, openAmount, openFileText, orderedDues, ownersNote, paymentText, standsIn, standsText, whyNoPayment,
} from './due-text';

/** The website's files are read as text: they use its own `@/` names, which lead elsewhere here. */
const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/dues', file), 'utf8').replace(/\r/g, '');

describe('a due has the words of the website', () => {
  const sentBack = (kind: 'PF' | 'INCOME_TAX') => notesBefore(pfDue({ kind, waits: true }), true).sentBack ?? '-';
  it.each<[string, string[]]>([
    ['DuesPage.tsx', [DUE_WORDS.about, DUE_WORDS.noMoney, DUE_WORDS.nothing.title, DUE_WORDS.nothing.body, standsText('SENT_BACK'), standsText('OWNER'), 'Last day', 'Not known']],
    ['DueDrawer.tsx', [
      DUE_WORDS.ownersPayments, DUE_WORDS.ownTax, DUE_WORDS.incomeTax, DUE_WORDS.newerFirst, DUE_WORDS.files, DUE_WORDS.correct.title, DUE_WORDS.correct.body, DUE_WORDS.correctFailed,
      ...sentBack('PF').split(/(?= was sent back)/), ...sentBack('INCOME_TAX').split(/(?= was sent back)/), 'Tax that was taken before ', ' is not in this amount.',
      '. In the books, paid from ', ' of it is professional tax that no salary took, and stays open there on the account for professional tax', '. Not in the books', 'Taken back by ', 'Entered by ',
      'in no approved return yet', ' with all of their amounts', 'The return was approved on ', 'The return is not approved yet.', 'Last day to pay', 'Why it was changed',
    ]],
    ['DueLists.tsx', [DUE_WORDS.lists, DUE_WORDS.aboutLists, DUE_WORDS.writtenDown]],
    ['due-text.ts', ['Professional tax for ', 'Welfare fund for ', 'Income tax on pay paid in ', fileName({ what: 'MONTH', ownerOnly: false }), fileName({ what: 'ARREARS', ownerOnly: false }), ", the Owner's run", Object.entries(DUE_STATUS).map(([state, name]) => `${state}: '${name}'`).join(', '),
      (ownersNote(1, true) ?? '-').split('run. ')[1], (ownersNote(1, false) ?? '-').split('run. ')[1]]],
  ])('from %s', (file, words) => {
    const text = website(file);
    expect(words.filter((word) => !text.includes(word))).toEqual([]);
  });
});

describe('a due is called by the time that it is for', () => {
  it('a month, a half-year or a year', () => {
    expect([pfDue(), taxDue(), taxDue({ month: '2026-04' }), pfDue({ kind: 'WELFARE_FUND', month: '2026-12' }), pfDue({ kind: 'INCOME_TAX' }), pfDue({ kind: 'ESI' })].map(dueName)).toEqual([
      'PF for January 2027', 'Professional tax for October 2026 to March 2027', 'Professional tax for April to September 2026', 'Welfare fund for 2026', 'Income tax on pay paid in January 2027', 'ESI for January 2027',
    ]);
  });

  it('and has an id that an address can name', () => {
    expect(['PF-2027-01', 'PROFESSIONAL-2026-10', 'WELFARE-2026-12', 'INCOME-2027-01'].every((id) => DUE_ID.test(id))).toBe(true);
    expect(['PF-2027-13', 'pf-2027-01', 'PF-2027-01/../x', 'PF', ''].some((id) => DUE_ID.test(id))).toBe(false);
  });
});

describe('the list', () => {
  const dues = [pfDue(), taxDue(), pfDue({ id: 'ESI-2027-01', kind: 'ESI', state: 'LATE' }), pfDue({ id: 'PF-2026-12', month: '2026-12', waits: true, state: null }), pfDue({ id: 'PF-2026-11', month: '2026-11', state: null, paid: null, payments: null })];
  const ids = (asked: Parameters<typeof askedDues>[1]) => askedDues(dues, asked).shown.map(({ id }) => id);

  it('has the kinds and the states of which there is something, in one order', () => {
    expect([kindsIn(dues), standsIn(dues)]).toEqual([['PF', 'ESI', 'PROFESSIONAL_TAX'], ['LATE', 'OPEN', 'PART', 'SENT_BACK', 'OWNER']]);
    expect(standsIn(dues).map(standsText)).toEqual(['Late', 'To pay', 'Partly paid', 'Run sent back', 'The Owner knows']);
  });

  it('is cut down by both, and by nothing that is not there', () => {
    expect([ids({ kind: 'PF' }), ids({ state: 'LATE' }), ids({ kind: 'PF', state: 'SENT_BACK' }), ids({ kind: 'ESI', state: 'OPEN' })]).toEqual([['PF-2027-01', 'PF-2026-12', 'PF-2026-11'], ['ESI-2027-01'], ['PF-2026-12'], []]);
    // A link to a kind of which nothing is due any more shows everything.
    expect(ids({ kind: 'WELFARE_FUND', state: 'PAID' })).toHaveLength(dues.length);
    expect(askedDues(dues, { kind: 'WELFARE_FUND' }).kind).toBeUndefined();
  });

  it('keeps the order of the server, or goes by the last day either way', () => {
    const some = [pfDue({ id: 'B', dueOn: '2027-02-15' }), pfDue({ id: 'C', dueOn: '2027-03-31' }), pfDue({ id: 'A', dueOn: '2027-01-21' })];
    const order = (by: Parameters<typeof orderedDues>[1]) => orderedDues(some, by).map(({ id }) => id).join('');
    expect([order('SERVER'), order('EARLIEST'), order('LATEST')]).toEqual(['BCA', 'ABC', 'CBA']);
  });

  it('says of each what is to pay, until when, and what was paid', () => {
    expect(dueRow(pfDue())).toEqual({ about: 'Last day: 15 Feb 2027', amount: '₹9,320', below: 'Paid ₹4,000', statuses: ['due-part'] });
    expect(dueRow(pfDue({ dueOn: null, state: 'LATE', paid: '0.00' }))).toMatchObject({ about: 'Last day: Not known', below: 'Paid ₹0', statuses: ['due-late'] });
    expect(dueRow(pfDue({ movedReason: 'More time' })).about).toBe('Last day: 15 Feb 2027, changed');
  });

  it('names no amount while the run is sent back, and nothing that was paid to whoever may not know it', () => {
    expect(dueRow(pfDue({ waits: true, amount: '0.00', state: null }))).toEqual({ about: 'Last day: 15 Feb 2027', amount: '—', below: 'Paid ₹4,000', statuses: [], stands: 'Run sent back' });
    expect(dueRow(pfDue({ paid: null, state: null, payments: null }))).toEqual({ about: 'Last day: 15 Feb 2027', amount: '₹9,320', statuses: [], stands: 'The Owner knows' });
  });
});

describe('one due', () => {
  it('has a line for each place, with its own day', () => {
    expect(dueLines(taxDue())).toEqual([{ label: 'Madurai, by 31 Mar 2027', amount: '₹690' }, { label: 'Madurai, not taken from the pay, by 31 Mar 2027', amount: '₹1,250' }, { label: 'Melur, by 15 Feb 2027', amount: '₹300' }]);
    expect(dueLines(pfDue())[0]).toEqual({ label: "Employees' share", amount: '₹4,320' });
  });

  it('says whose pay is not in its numbers, and who knows what was paid', () => {
    expect(notesBefore(pfDue(), false)).toEqual({ ofOwner: null, sentBack: null });
    expect(notesBefore(pfDue({ inOwnersRun: 1, payments: null }), false).ofOwner).toBe("1 person is in the Owner's run. They are not in these numbers, and only the Owner enters what was paid.");
    expect(notesBefore(pfDue({ inOwnersRun: 2 }), true).ofOwner).toBe("2 people are in the Owner's run. They are in these numbers, and nobody else sees them.");
    // Also when nobody of the month is in the run of the Owner.
    expect(notesBefore(pfDue({ payments: null }), false).ofOwner).toBe(DUE_WORDS.ownersPayments);
  });

  it('says what its amount does not have in it', () => {
    expect([notesAfter(pfDue()), notesAfter(taxDue({ takenBefore: '2027-01' })), notesAfter(pfDue({ kind: 'INCOME_TAX' }))]).toEqual([[], ['Tax that was taken before January 2027 is not in this amount.', DUE_WORDS.ownTax], [DUE_WORDS.incomeTax]]);
  });

  it('has open what is not paid yet, to the paisa, and never less than nothing', () => {
    expect([pfDue(), pfDue({ paid: null }), pfDue({ paid: '9320.00' }), pfDue({ paid: '9400.00' }), pfDue({ amount: '0.30', paid: '0.10' })].map(openAmount)).toEqual(['5320.00', '9320.00', '0.00', '0.00', '0.20']);
  });

  it('says of a payment what came on top, and whether it stands in the books', () => {
    expect(paymentText(payment(), false)).toBe('Paid on 10 Feb 2027, and ₹12 interest. Entered by Meena Iyer');
    expect(paymentText(payment({ fee: '50.50' }), true)).toBe('Paid on 10 Feb 2027, and ₹12 interest and ₹50.50 fee. Entered by Meena Iyer. Not in the books');
    expect(paymentText(payment({ interest: '0.00', account: '1121 Bank', staysOpen: '300.00' }), true)).toBe(
      'Paid on 10 Feb 2027. Entered by Meena Iyer. In the books, paid from 1121 Bank. ₹300 of it is professional tax that no salary took, and stays open there on the account for professional tax',
    );
    expect(paymentText(payment({ takenBack: { by: 'Ravi', at: '2027-02-11T20:00:00.000Z', reason: 'Typed twice' } }), true)).toBe('Taken back by Ravi on 12 Feb 2027: Typed twice');
  });

  it('has one list for each place, or one for all', () => {
    expect([listsOf(taxDue()), listsOf(pfDue({ kind: 'WELFARE_FUND' })), listsOf(pfDue())]).toEqual([[{ name: 'Madurai', placeId: 'm' }, { name: 'Melur', placeId: 'v' }], [{ name: 'Welfare fund' }], []]);
  });

  it('names its files, and no number of people that the server does not tell', () => {
    expect([pfFile(), pfFile({ people: null, ownerOnly: true }), pfFile({ what: 'ARREARS', people: 1 })].map(madeFileTitle)).toEqual(['File of the month, 2 people', "File of the month, the Owner's run", 'File of arrears, 1 person']);
    expect([pfFile(), pfFile({ approvedOn: '2027-02-12' })].map(madeFileText)).toEqual(['Made by Meena Iyer on 11 Feb 2027. The return is not approved yet.', 'Made by Meena Iyer on 11 Feb 2027. The return was approved on 12 Feb 2027.']);
    expect([openFileText({ what: 'MONTH', ownerOnly: false, people: 2 }), openFileText({ what: 'ARREARS', ownerOnly: false, people: 1 })]).toEqual(['2 people in no approved return yet', '1 person in no approved return yet with all of their amounts']);
  });
});

describe('what somebody can do about a due', () => {
  const all = { changes: true, takesFiles: true };

  it('is nothing for somebody who only reads', () => {
    expect(dueSteps(taxDue(), { changes: false, takesFiles: false })).toEqual({ changes: false, pays: false, makesFiles: false, lists: [], seesCorrections: false });
  });

  it('is no payment while the payments are with the Owner, and none while the run is sent back', () => {
    expect([pfDue(), pfDue({ payments: null, paid: null, state: null }), pfDue({ waits: true })].map((due) => dueSteps(due, all).pays)).toEqual([true, false, false]);
    expect(dueSteps(taxDue({ waits: true }), all).lists).toEqual([]);
  });

  it('is said in a window that was open before', () => {
    const [sentBack, hidden] = [pfDue({ waits: true }), pfDue({ payments: null })];
    expect([whyNoPayment(pfDue(), true), whyNoPayment(sentBack, false), whyNoPayment(hidden, false), whyNoPayment(pfDue({ inOwnersRun: 1 }), false)]).toEqual([null, notesBefore(sentBack, true).sentBack, DUE_WORDS.ownersPayments, 'You cannot enter a payment any more.']);
  });

  it('is no file and no list without the right to private numbers', () => {
    expect(dueSteps(taxDue(), { changes: true, takesFiles: false })).toMatchObject({ pays: true, makesFiles: false, lists: [] });
    expect(dueSteps(taxDue(), all).lists).toHaveLength(2);
  });

  it('is to correct something only once a return is approved', () => {
    const files = [pfFile({ approvedOn: '2027-02-12' })];
    expect([dueSteps(pfDue({ files: [pfFile()] }), all), dueSteps(pfDue({ files }), all), dueSteps(pfDue({ files }), { changes: true, takesFiles: false })].map(({ seesCorrections }) => seesCorrections)).toEqual([false, true, false]);
  });

  it('does not hang on the books', () => {
    expect(dueSteps(pfDue({ books: inBooks({ notThere: true }) }), all).pays).toBe(true);
  });
});
