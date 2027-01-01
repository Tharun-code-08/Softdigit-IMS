import { describe, expect, it } from 'vitest';
import { approvalWords, booksAfter, booksBefore, checkRows, differenceOf, inGroups, isForOwner, isMonthClose, limitsOf, NOT_IN_NUMBERS, whoOf, whyNotSend } from './check-text';
import { check, fullRun, inReview, listed, oldRun, point } from './run-fixtures';

const less = point('NET_CHANGED', '1', 'Asha Rao');
const noBank = point('NO_BANK', '4', 'Devi Nair');
const undecided = point('NOT_DECIDED', '2', 'Bala Kumar', { link: '/hr/employees/2?tab=salary' });

describe('the points of a check', () => {
  it('stand under a heading, also one that the page does not know', () => {
    const later = point('SOMETHING_NEW', '9', 'Kiran');
    expect(inGroups([later, noBank, less]).map(({ title, points }) => [title, points.map(({ name }) => name)])).toEqual([['Bank accounts', ['Devi Nair']], ['Pay', ['Asha Rao']], ['Other points', ['Kiran']]]);
    expect(inGroups([])).toEqual([]);
    expect([whoOf(less), whoOf(point('NO_ACCOUNT', null, null))]).toEqual(['Asha Rao', 'Books']);
  });

  const words = (rows: ReturnType<typeof checkRows>) => rows.map((row) => (row.row === 'point' ? row.point.hash : row.row === 'title' && row.none ? `${row.title}: ${row.none}` : row.title));
  it('make one list, where each has its own place', () => {
    const rows = checkRows(check({ mustFix: [undecided], lookAt: [less, noBank] }), true);
    expect(words(rows)).toEqual(['Must be put right (1)', 'NOT_DECIDED-2', 'Look at (2)', 'Bank accounts', 'NO_BANK-4', 'Pay', 'NET_CHANGED-1']);
    expect(rows.filter((row) => row.row === 'point' && row.part === 'fix')).toHaveLength(1);
    expect(new Set(rows.map(({ id }) => id)).size).toBe(rows.length);
  });

  it('say that there is none only where somebody can know it', () => {
    expect(words(checkRows(check(), true))).toEqual(['Must be put right: Nothing has to be put right.', 'Look at: Nothing to look at.']);
    expect(words(checkRows(check({ comparedWith: null }), true))).toEqual(['Must be put right: Nothing has to be put right.']);
    expect(words(checkRows(check(), false))).toEqual(['Look at: Nothing to look at.']);
  });

  it('about the own pay are for the Owner, and those about the company for HR', () => {
    const isOwn = (id: string) => id === '2';
    expect([isForOwner(undecided, isOwn), isForOwner(less, isOwn), isForOwner(point('PART_NOT_SET', '2', 'Bala Kumar', { link: '/hr/payroll/components' }), isOwn), isForOwner(point('PT_NOT_DECIDED', '2', 'Bala Kumar', { link: '/hr/payroll/opening?month=2027-01' }), isOwn), isForOwner(point('X', null, null), () => true)]).toEqual([true, false, false, true, false]);
  });
});

describe('sending a draft for review', () => {
  it.each([
    [{ hasPayslips: false, upToDate: false, toFix: 2, open: 1 }, 'Calculate first.'],
    [{ hasPayslips: true, upToDate: false, toFix: 2, open: 1 }, 'Calculate again first.'],
    [{ hasPayslips: true, upToDate: true, toFix: 2, open: 1 }, '2 points must be put right first.'],
    [{ hasPayslips: true, upToDate: true, toFix: 1, open: 0 }, '1 point must be put right first.'],
    [{ hasPayslips: true, upToDate: true, toFix: 0, open: 4 }, '4 points are not ticked yet.'],
    [{ hasPayslips: true, upToDate: true, toFix: 0, open: 1 }, '1 point is not ticked yet.'],
    [{ hasPayslips: true, upToDate: true, toFix: 0, open: 0 }, ''],
  ])('says what comes first: %o', (state, text) => {
    expect(whyNotSend(state)).toBe(text);
  });

  it('goes only by a check of the same payslips and the same review', () => {
    const reviewedAt = '2027-02-01T05:00:00.000Z';
    expect([differenceOf(fullRun(), check()), differenceOf(inReview(), check({ reviewedAt })), differenceOf(fullRun(), undefined)]).toEqual(['', '', '']);
    const others = [differenceOf(fullRun(), check({ calculation: 'c2' })), differenceOf(inReview(), check()), differenceOf(inReview(), check({ reviewedAt: '2027-01-31T05:00:00.000Z' }))];
    expect(others.every(Boolean)).toBe(true);
    // Each is another one, so that each is read again.
    expect(new Set(others).size).toBe(3);
  });
});

it('says what nobody could compare, and not before the runs are known', () => {
  const run = fullRun();
  const texts = (...asked: Parameters<typeof limitsOf>) => limitsOf(...asked).map(({ text }) => text);
  expect(texts(run, check({ unread: 1 }), undefined)).toEqual(['The bank or ID numbers of 1 person could not be read, so nobody can say whether two people share one.']);
  const none = check({ comparedWith: null });
  expect([texts(run, none, undefined), texts(run, none, []), texts(run, none, [listed({ month: '2026-12' })]), texts(fullRun({ type: 'EXTRA' }), none, [])]).toEqual([
    [], ['There is no payroll of December 2026 to compare with.'], ['The payroll of December 2026 is not finished, so nothing is compared with it.'], [],
  ]);
});

it('knows the links to month close, which is not for everybody who sees pay', () => {
  expect(['/hr/month-close?month=2026-12', '/hr/month-close', '/hr/employees/2?tab=job', undefined].map(isMonthClose)).toEqual([true, true, false, false]);
});

it('says beside the yes what it is about, and that something changed since the review', () => {
  expect([approvalWords(inReview()), approvalWords(inReview(), true), approvalWords(oldRun({ status: 'REVIEW' })), approvalWords(inReview({ netTotal: null, hiddenSinceCount: 1 }))]).toEqual([
    '5 people, ₹39,661 net', 'Read above what the books show, and tick it.', '0 people, ₹6,400.50 net', 'No total, because the pay of 1 person is with the Owner.',
  ]);
  expect([approvalWords(inReview({ outOfDate: true })), approvalWords(inReview({ outOfDate: true }), true)]).toEqual([`5 people, ₹39,661 net. ${NOT_IN_NUMBERS}`, `Read above what the books show, and tick it. ${NOT_IN_NUMBERS}`]);
});

it('says what a yes does in the books, and what it did', () => {
  const books = (state: 'NOT_IN_USE' | 'BEFORE_START' | 'WILL_BOOK' | 'BOOKED' | 'NO_ENTRY' | 'NOTHING') => ({ state, day: '2027-01-31', mustKnow: null });
  expect([booksBefore(undefined), booksBefore(books('NOT_IN_USE')), booksBefore(books('BEFORE_START')), booksBefore(books('WILL_BOOK'))]).toEqual([
    null, null, 'Your books start later, so this run makes no entry.', 'With your yes the run goes into the books on Sunday 31 January 2027. Later each payment is an entry of its own: whoever can open the books sees its amount, but no name.',
  ]);
  expect([booksAfter(undefined), booksAfter(books('BEFORE_START')), booksAfter(books('BOOKED')), booksAfter(books('NO_ENTRY')), booksAfter(books('NOTHING'))]).toEqual([null, null, 'In the books on Sunday 31 January 2027.', 'The books do not have this run.', 'Nothing of this run goes into the books.']);
});
