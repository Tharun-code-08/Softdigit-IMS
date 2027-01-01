import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyTotals, missingTotalsText, NOT_TAKEN, openingAsked, readTotals, shownAmount, TOTALS_WORDS, totalsFacts, totalsRequest, totalsStart, type OpeningAmounts, type TotalsColumn, type TotalsField } from './totals-form';
import { checkedTitle, importAbout, saveQuestion, savedText, templateText, TOTALS_IMPORT } from './totals-import';

const website = (...files: string[]) => files.map((file) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/payroll/opening', file), 'utf8').replace(/\r/g, '')).join('\n');
const column = (field: TotalsField): TotalsColumn => ({ field, name: `Column ${field}`, about: '' });
const ALL = (['pay', 'payWithoutBonus', 'incomeTax', 'ptFirstHalf', 'ptSecondHalf', 'lastYearPay'] as const).map(column);
const totals: OpeningAmounts = { pay: '162000.00', payWithoutBonus: '150000.50', incomeTax: '0.00', ptFirstHalf: '0.00', ptSecondHalf: null, lastYearPay: null };
const EMPTY = totalsStart({ version: 0, totals: null });

describe('opening totals have the words of the website', () => {
  it('on their page, in the window and on Pay setup', () => {
    const text = website('OpeningTotalsPage.tsx', 'TotalsDialog.tsx', 'OpeningCard.tsx', 'totals-form.ts');
    const empties = [emptyTotals({ firstMonth: '2027-01', tellsAll: true }, true), emptyTotals({ firstMonth: '2027-01', tellsAll: false }, true), emptyTotals({ firstMonth: '2027-01', tellsAll: true }, false)];
    const said = [
      ...Object.values(TOTALS_WORDS), `'${NOT_TAKEN}'`, `'${shownAmount('ptFirstHalf', null)}'`, `'${shownAmount('pay', null)}'`, ...Object.values(readTotals({ ...EMPTY, incomeTax: '1.234' }, ALL).wrong), ...empties.map(({ title }) => title),
      ...empties.map(({ message }) => message.replace('January 2027', '${formatMonth(totals.firstMonth)}')), missingTotalsText({ missing: 0, tellsAll: true }), missingTotalsText({ missing: 0, tellsAll: false }), "'has' : 'have'} none yet.",
    ];
    expect(said.filter((words) => !text.includes(words))).toEqual([]);
  });

  it('on the import', () => {
    const text = website('OpeningTotalsImportPage.tsx').replace(/\$\{people\([a-z.]+\)\}/g, '1 person').replace(/\$?\{formatMonth\(month\)\}/g, 'January 2027').replace(/\{MOST_PEOPLE\}/g, '500');
    const { path: address, ...words } = TOTALS_IMPORT;
    const [question, saved] = [saveQuestion(1), savedText({ people: 1, changed: 1 })];
    const said = [...Object.values(words), importAbout('2027-01'), templateText('2027-01'), question.title, question.message, question.confirmLabel, saved.title, saved.body, savedText({ people: 1, changed: 0 }).body, checkedTitle({ errors: 0, people: 1 }), 'Nothing can be saved yet: '];
    expect(said.filter((one) => !text.includes(one))).toEqual([]);
    expect(readFileSync(path.resolve(__dirname, '../../../../web/src/hooks/use-opening-totals.ts'), 'utf8')).toContain(`PATH = '${address}'`);
    expect([checkedTitle({ errors: 1, people: 4 }), checkedTitle({ errors: 3, people: 4 }), savedText({ people: 14, changed: 3 }).body]).toEqual(['Nothing can be saved yet: 1 error', 'Nothing can be saved yet: 3 errors', '3 people had none before, or other amounts.']);
  });
});

describe('what is there', () => {
  it('says apart what is 0, not taken yet and not known', () => {
    expect([shownAmount('incomeTax', '0.00'), shownAmount('ptFirstHalf', '0'), shownAmount('ptFirstHalf', '1250.00'), shownAmount('pay', '150000.50')]).toEqual(['₹0', 'Not taken yet', '₹1,250', '₹1,50,000.50']);
    expect(totalsFacts(totals, [column('pay'), column('ptSecondHalf')])).toEqual([{ label: 'Column pay', value: '₹1,62,000' }, { label: 'Column ptSecondHalf', value: 'Nobody has said' }]);
  });

  it('never says that all is done to somebody who is not told about everybody', () => {
    expect([emptyTotals({ firstMonth: '2027-01', tellsAll: false }, true).isDone, emptyTotals({ firstMonth: '2027-01', tellsAll: true }, true).isDone, emptyTotals({ firstMonth: '2027-01', tellsAll: true }, false).isDone]).toEqual([false, true, false]);
    expect(missingTotalsText({ missing: 0, tellsAll: false })).not.toContain('Everybody has');
    expect([missingTotalsText({ missing: 1, tellsAll: false }), missingTotalsText({ missing: 4, tellsAll: true })]).toEqual(['1 person has none yet.', '4 people have none yet.']);
  });
});

describe('what is typed for one person', () => {
  it('starts with what is saved', () => {
    expect(totalsStart({ version: 3, totals })).toEqual({ version: 3, pay: '162000.00', payWithoutBonus: '150000.50', incomeTax: '0.00', ptFirstHalf: NOT_TAKEN, ptSecondHalf: '', lastYearPay: '' });
  });

  it('goes back the same when nothing was changed', () => {
    expect(readTotals(totalsStart({ version: 3, totals }), ALL)).toEqual({ amounts: { ...totals, ptFirstHalf: '0' }, wrong: {} });
  });

  it('needs both salaries, and leaves open what nobody knows', () => {
    expect(readTotals(EMPTY, ALL)).toEqual({ amounts: { pay: '0', payWithoutBonus: '0', incomeTax: '0', ptFirstHalf: null, ptSecondHalf: null, lastYearPay: null }, wrong: { pay: 'Type the salary, or 0.', payWithoutBonus: 'Type the salary, or 0.' } });
    expect(readTotals({ ...EMPTY, pay: '0', payWithoutBonus: '0', ptFirstHalf: NOT_TAKEN, lastYearPay: '145000.' }, ALL)).toEqual({ amounts: { pay: '0', payWithoutBonus: '0', incomeTax: '0', ptFirstHalf: '0', ptSecondHalf: null, lastYearPay: '145000' }, wrong: {} });
  });

  it('is refused here when the server would not take it', () => {
    // Only a half-year of professional tax has the words for 0.
    expect(Object.keys(readTotals({ ...EMPTY, pay: '1234567890123', payWithoutBonus: '1.234', incomeTax: NOT_TAKEN, lastYearPay: '.' }, ALL).wrong)).toEqual(['pay', 'payWithoutBonus', 'incomeTax', 'lastYearPay']);
  });

  it('sends nothing that this first month does not ask for', () => {
    expect(readTotals({ ...EMPTY, pay: '5', lastYearPay: '900' }, [column('lastYearPay')])).toEqual({ amounts: { pay: '0', payWithoutBonus: '0', incomeTax: '0', ptFirstHalf: null, ptSecondHalf: null, lastYearPay: '900' }, wrong: {} });
  });

  it('goes with the month and the version that were shown', () => {
    expect(totalsRequest('e1', '2027-01', { ...EMPTY, version: 2, pay: '10', payWithoutBonus: '10' }, ALL)).toEqual({
      method: 'PUT', path: '/payroll/employees/e1/opening-totals', body: { firstMonth: '2027-01', pay: '10', payWithoutBonus: '10', incomeTax: '0', ptFirstHalf: null, ptSecondHalf: null, lastYearPay: null, version: 2 },
    });
    expect([openingAsked({ month: '', onlyMissing: false }), openingAsked({ month: '2027-01', onlyMissing: true })]).toEqual([{}, { firstMonth: '2027-01', show: 'missing' }]);
  });
});
