import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  aboutCode, ADD_START, addedMeanwhile, addProblems, addRequest, archiveRequest, basesOf, employeeCountOf, isNewCalc, isOtherPart, kindProblems, kindRequest, kindStart, laterText, PART_WORDS, partGroups, partRow, renameRequest, stillHaveText, switchRequest,
  TYPES, withKind, withNewKind, withoutKindText, withType, type AddForm,
} from './part-form';
import type { PayPart } from './pay-types';
import { saveProblem } from './save-problem';

const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/payroll', file), 'utf8').replace(/\r/g, '');
const part = (more: Partial<PayPart> = {}): PayPart => ({
  id: 'basic', code: 'BASIC', name: 'Basic pay', type: 'EARNING', isStatutory: false, isActive: true, kind: 'BASIC', wageGroup: 'FULL', calc: 'FIXED', percentOfId: null, reducedForUnpaid: true, countsForPt: true, taxable: true, ...more,
});
const rent = part({ id: 'rent', code: 'HRA', name: 'House rent', kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: 'basic', reducedForUnpaid: false });
const old = part({ id: 'pf', code: 'PF', name: 'PF', type: 'DEDUCTION', isStatutory: true, kind: null, wageGroup: null, countsForPt: null, taxable: null });
const refusal = (code: string, details: object = {}) => ({ response: { status: 409, data: { error: { code, message: 'A salary component coded "HRA" already exists.', details } } } });

it('the parts of pay have the words of the website', () => {
  const pages = ['ComponentsPage.tsx', 'PartKindDialog.tsx', 'PartCalcFields.tsx', 'TaxMarkFields.tsx', 'ArchiveComponentDialog.tsx', 'RenameComponentDialog.tsx'].map(website).join('\n');
  const words = Object.values(PART_WORDS).flatMap((one) => (typeof one === 'string' ? [one] : Object.values(one)));
  const wrong = [addProblems(ADD_START, true), addProblems({ ...ADD_START, calc: 'PERCENT' }, true), kindProblems({ ...kindStart(old), kind: '' })].flatMap((found) => Object.values(found));
  const said = [...words, ...wrong, ...TYPES.map(({ title }) => `label: '${title}'`), 'still have it in their pay.', 'an amount for it that starts after ', ...partRow(part(), [], true).facts.map(({ label }) => `header: '${label}'`), "header: 'Statutory'"];
  expect(said.filter((text) => !pages.includes(text))).toEqual([]);
});

describe('the list', () => {
  it('says what each part is, and names what is missing', () => {
    expect(partRow(part(), [], true).text).toBe('Basic pay');
    expect(partRow(rent, [part(), rent], true)).toEqual({
      text: 'House rent. A percentage of Basic pay. Not reduced for unpaid days',
      facts: [
        { label: 'Code', value: 'HRA' }, { label: 'Type', value: 'Earning' }, { label: 'Kind', value: 'House rent' }, { label: 'Counts for PF and ESI', value: 'Only what is above half of all pay' }, { label: 'Typed as', value: 'A percentage of Basic pay' },
      ],
    });
    expect([partRow(old, [], true).text, partRow(rent, [], true).text.includes('A percentage of another part')]).toEqual(['No kind yet', true]);
    expect(withoutKindText([part(), old, part({ kind: null, isActive: false })])).toBe('PF has no kind yet.');
    const all = [withoutKindText([old, part({ kind: null, name: 'Bata' })]), withoutKindText([part()]), withoutKindText([])];
    expect(all).toEqual(['PF and Bata have no kind yet.', 'Every active pay part has a kind.', 'There are no pay parts yet.']);
    expect(all.slice(1).filter((text) => !website('setup/PaySetupPage.tsx').includes(text))).toEqual([]);
  });

  it('has the mark "statutory" in a company without the new payroll', () => {
    expect(partRow(old, [], false)).toEqual({ text: 'PF', facts: [{ label: 'Code', value: 'PF' }, { label: 'Type', value: 'Deduction' }, { label: 'Statutory', value: 'Yes' }] });
  });

  it('has those in use first, and the archive at the end', () => {
    const gone = part({ id: 'x', name: 'Old bonus', isActive: false });
    expect(partGroups([old, gone, part()]).map(({ title, parts }) => [title, parts.map(({ name }) => name)])).toEqual([['Earnings', ['Basic pay']], ['Deductions', ['PF']], ['Archived', ['Old bonus']]]);
    expect(partGroups([part()]).map(({ title }) => title)).toEqual(['Earnings']);
  });
});

describe('what a part is', () => {
  it('starts with what is saved, and an old deduction as what it most likely is', () => {
    expect(kindStart(rent)).toEqual({ kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: 'basic', reducedForUnpaid: false, marks: { countsForPt: true, taxable: true } });
    expect([kindStart(old).kind, kindStart(part({ kind: null })).kind, kindStart({ ...old, isStatutory: false }).kind]).toEqual(['OLD_STATUTORY', '', '']);
  });

  it('brings its own group and marks with another kind, and its saved ones with the kind of before', () => {
    const mine = part({ kind: 'BONUS', wageGroup: 'FULL', countsForPt: true });
    expect(withKind(mine, 'TRAVEL')).toEqual({ kind: 'TRAVEL', wageGroup: 'ALLOWANCE', marks: { countsForPt: true, taxable: true } });
    expect(withKind(mine, 'BILL_REFUND')).toEqual({ kind: 'BILL_REFUND', wageGroup: 'NEVER', marks: { countsForPt: false, taxable: false } });
    expect(withKind(mine, 'BONUS').marks).toEqual({ countsForPt: true, taxable: true });
  });

  it('sends the kind with its group, and of the rest only what is another answer', () => {
    const start = kindStart(part());
    expect(kindRequest(part(), start)).toEqual({ method: 'PATCH', path: '/payroll/components/basic', body: { kind: 'BASIC', wageGroup: 'FULL' } });
    expect(kindRequest(part(), { ...start, calc: 'PERCENT', percentOfId: 'da', reducedForUnpaid: false, marks: { countsForPt: true, taxable: false } }).body).toEqual({ kind: 'BASIC', wageGroup: 'FULL', calc: 'PERCENT', percentOfId: 'da', reducedForUnpaid: false, taxable: false });
    expect(kindRequest(old, kindStart(old)).body).toEqual({ kind: 'OLD_STATUTORY' });
    // The marks of a new kind are compared with those that the kind brings.
    expect(kindRequest(part(), { ...start, ...withKind(part(), 'BONUS') }).body).toEqual({ kind: 'BONUS', wageGroup: 'ALLOWANCE' });
  });

  it('is typed in another way only when that changes', () => {
    expect([isNewCalc(rent, kindStart(rent)), isNewCalc(rent, { calc: 'PERCENT', percentOfId: 'da' }), isNewCalc(rent, { calc: 'FIXED', percentOfId: 'basic' }), isNewCalc(part(), { calc: 'FIXED', percentOfId: 'da' })]).toEqual([false, true, true, false]);
    expect(kindProblems({ ...kindStart(part()), calc: 'PERCENT' })).toEqual({ percentOfId: 'Choose the other part.' });
  });

  it('can be a percentage of another amount in use, or of the part of now', () => {
    const da = part({ id: 'da', name: 'Dearness' });
    const gone = part({ id: 'gone', name: 'Gone', isActive: false });
    expect(basesOf([part(), da, rent, old, gone], { percentOfId: '', partId: 'da' }).map(({ label }) => label)).toEqual(['Basic pay']);
    expect(basesOf([part(), gone], { percentOfId: 'gone', partId: 'rent' }).map(({ label }) => label)).toEqual(['Basic pay', 'Gone']);
  });

  it('is another one once somebody changed it, but not for a new name', () => {
    expect([isOtherPart(part(), part({ name: 'Basic' })), isOtherPart(part(), part({ taxable: false })), isOtherPart(part(), part({ onlyOwner: true })), isOtherPart(part(), undefined)]).toEqual([false, true, true, true]);
  });
});

describe('a new part', () => {
  const typed: AddForm = { ...ADD_START, code: ' hra ', name: ' House rent ', ...withNewKind('HOUSE_RENT') };

  it('sends its kind and only what differs from it', () => {
    expect(addRequest(typed, true)).toEqual({ path: '/payroll/components', body: { code: 'HRA', name: 'House rent', type: 'EARNING', kind: 'HOUSE_RENT' } });
    expect(addRequest({ ...typed, calc: 'PERCENT', percentOfId: 'basic', reducedForUnpaid: false, marks: { countsForPt: false, taxable: true } }, true).body).toEqual({
      code: 'HRA', name: 'House rent', type: 'EARNING', kind: 'HOUSE_RENT', calc: 'PERCENT', percentOfId: 'basic', reducedForUnpaid: false, countsForPt: false,
    });
  });

  it('has the mark "statutory" and no kind without the new payroll', () => {
    expect(addRequest({ ...ADD_START, code: 'pf', name: 'PF', type: 'DEDUCTION', isStatutory: true }, false).body).toEqual({ code: 'PF', name: 'PF', type: 'DEDUCTION', isStatutory: true });
    expect([addProblems(ADD_START, false), addProblems({ ...typed, ...withType('DEDUCTION') }, true)]).toEqual([{ code: 'Type a code', name: 'Type a name' }, { kind: 'Choose a kind' }]);
  });

  it('marks the code that is there already', () => {
    expect(saveProblem(aboutCode(refusal('DUPLICATE_RECORD')), ['code']).fields).toEqual({ code: 'A salary component coded "HRA" already exists.' });
    expect(saveProblem(aboutCode(refusal('OTHER')), ['code']).fields).toEqual({});
  });

  it('is found after a lost answer, and no other part is taken for it', () => {
    const before = new Set(['basic']);
    expect([addedMeanwhile([part(), rent], before, typed), addedMeanwhile([part(), rent], new Set(['basic', 'rent']), typed), addedMeanwhile([part(), { ...rent, name: 'Rent' }], before, typed)]).toEqual([true, false, false]);
  });
});

describe('the archive', () => {
  it('asks for the last day while people have the part, and again when pay starts after it', () => {
    expect([switchRequest(part()).body, switchRequest(part({ isActive: false })).body, renameRequest(part(), ' Basic ').body]).toEqual([{ isActive: false }, { isActive: true }, { name: 'Basic' }]);
    expect(archiveRequest(part(), '2027-01-31', null).body).toEqual({ isActive: false, lastDay: '2027-01-31' });
    const later = { lastDay: '2027-01-31', employeeCount: 1 };
    expect(archiveRequest(part(), '2027-01-31', later).body).toEqual({ isActive: false, lastDay: '2027-01-31', confirmLaterLines: true });
    // The yes was about another day.
    expect(archiveRequest(part(), '2027-02-28', later).body).toEqual({ isActive: false, lastDay: '2027-02-28' });
  });

  it('says how many people it is about, as far as the server does', () => {
    expect([employeeCountOf(refusal('COMPONENT_IN_USE', { employeeCount: 3 })), employeeCountOf(refusal('COMPONENT_IN_USE'))]).toEqual([3, null]);
    expect([stillHaveText(1), stillHaveText(3), stillHaveText(null)]).toEqual(['1 person still has it in their pay.', '3 people still have it in their pay.', 'Some people still have it in their pay.']);
    expect(laterText({ lastDay: '2027-01-31', employeeCount: 1 })).toMatch(/^1 person has an amount for it that starts after 31 Jan 2027\. If you archive it now/);
    expect(laterText({ lastDay: '2027-01-31', employeeCount: null })).toMatch(/^Some people have an amount/);
  });
});
