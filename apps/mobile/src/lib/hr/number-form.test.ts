import { describe, expect, it } from 'vitest';
import type { InputPerson, NumberKind } from './input-types';
import { fieldsOf, foundIn, hasGoneNumbers, inputLines, isStoredElse, listedInputs, monthToShow, nextToType, nobodyText, numbersForm, numbersPlan, personIn, personNotices, whyNotType, type NumbersForm, type Saving } from './number-form';
import { inputPerson, PER_MONTH, typedInput } from './run-fixtures';
import type { Stored } from './save-in-turn';

const STORED: Stored<NumberKind> = { UNPAID_DAYS: typedInput('i1', 'UNPAID_DAYS', { number: '2' }), HOURS: typedInput('i2', 'HOURS', { number: '208' }), HOLIDAYS_WORKED: typedInput('i3', 'HOLIDAYS_WORKED', { number: '1' }) };
const SAVING: Saving = { employeeId: '1', month: '2027-01', fields: PER_MONTH, needsNumber: true };
const plan = (typed: Partial<NumbersForm>, saving: Partial<Saving> = {}) => numbersPlan({ ...numbersForm(STORED), ...typed }, { ...SAVING, ...saving });
const closed = { openDays: 0, untimedDays: 0, unpaidDays: 1, missedMinutes: 0, normalMinutes: 600, permissionMinutes: 0, extraMinutes: 0, holidaysWorked: 0, isAbsent: false };

describe('the numbers of a person and a month', () => {
  it('send a new, a changed and an emptied one, and nothing for one that stays', () => {
    const { changed, problems, requestOf } = plan({ UNPAID_DAYS: '1.5', HOURS: ' 208.0 ', EXTRA_HOURS: '4', HOLIDAYS_WORKED: '', reason: ' From the register ' });
    expect([changed, problems]).toEqual([['UNPAID_DAYS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED'], {}]);
    const sent = changed.map((kind) => requestOf(kind, () => `key-${kind}`));
    const common = { employeeId: '1', month: '2027-01', reason: 'From the register' };
    expect(sent.map(({ method, path, body }) => [method, path, body])).toEqual([
      [undefined, '/payroll/inputs', { ...common, kind: 'UNPAID_DAYS', number: '1.5', replaces: 'i1', key: 'key-UNPAID_DAYS' }], [undefined, '/payroll/inputs', { ...common, kind: 'EXTRA_HOURS', number: '4', replaces: null, key: 'key-EXTRA_HOURS' }],
      ['DELETE', '/payroll/inputs/i3', undefined],
    ]);
  });

  it('want a reason for a number, and none to take one out', () => {
    expect([plan({ UNPAID_DAYS: '3' }).problems, plan({ UNPAID_DAYS: '' }).problems, plan({ EXTRA_HOURS: '0', reason: 'x' }).changed]).toEqual([{ reason: 'Write why.' }, {}, ['EXTRA_HOURS']]);
  });

  it('refuse what is no number with at most two decimals', () => {
    const wrong = 'Type a number with at most two decimals, such as 1.5.';
    expect(plan({ UNPAID_DAYS: '1.555', HOURS: 'many', EXTRA_HOURS: '.5', reason: 'x' }).problems).toEqual({ UNPAID_DAYS: wrong, HOURS: wrong });
  });

  it('do not take a reason alone, but let it go along to the next person', () => {
    expect([plan({ reason: 'Sick leave' }).problems, plan({ reason: 'Sick leave' }, { needsNumber: false }).problems, plan({}).problems]).toEqual([{ reason: 'Change a number first. The reason is saved with it.' }, {}, {}]);
  });

  it('go by what is stored now, which stands beside what is typed', () => {
    const values = { ...numbersForm(STORED), UNPAID_DAYS: '3' };
    expect([isStoredElse('UNPAID_DAYS', values), isStoredElse('HOURS', values), isStoredElse('EXTRA_HOURS', { ...values, EXTRA_HOURS: '4' })]).toEqual([true, false, false]);
  });

  it('have a field for what counts, and for a number that does not any more, unless the days come from attendance', () => {
    const extra = { EXTRA_HOURS: typedInput('i4', 'EXTRA_HOURS', { number: '4' }) };
    expect([fieldsOf({ takes: ['UNPAID_DAYS'] }, extra), fieldsOf({ takes: ['UNPAID_DAYS'], closed }, extra), fieldsOf({ takes: [] }, {})]).toEqual([['UNPAID_DAYS', 'EXTRA_HOURS'], ['UNPAID_DAYS'], []]);
  });
});

describe('the people of a month', () => {
  const people = [inputPerson('1', 'Asha Rao'), inputPerson('2', 'Bala Kumar', { mayType: false }), inputPerson('3', 'Devi Nair', { takes: [] }), inputPerson('4', 'Asha Devi')];

  it('can be searched, and "Save and next" goes on with the next one who can be typed', () => {
    expect([foundIn(people, ' ASHA').length, foundIn(people, 'emp-3').length]).toEqual([2, 1]);
    const next = (id: string, search = '', isClosed = false) => nextToType(people, id, { search, isClosed });
    expect([next('1'), next('4'), next('1', 'asha'), next('9')]).toEqual(['4', undefined, '4', undefined]);
    // A link can open somebody whom the search leaves out.
    expect(next('1', 'devi')).toBe('4');
  });

  it('say how many days they belong to it, what is typed, and what one has to know', () => {
    const one = inputPerson('1', 'Asha Rao', { employedDays: 11, state: 'NOT_PAID', closed, inputs: [STORED.UNPAID_DAYS!], collectOutside: '600.00' });
    expect(inputLines(one, '2027-02')).toEqual({ days: '11 of 28 days', facts: ['10 h worked, 1 unpaid day', '2 unpaid days'], warnings: ['Not paid yet', '₹600 too much was paid, and no run takes it back'] });
    expect(inputLines(inputPerson('1', 'Asha Rao', { employedDays: 0, state: 'NOT_PAID' }), '2027-01')).toEqual({ days: 'Not in the payroll of this month', facts: [], warnings: [] });
  });

  it('are found in the newest list only', () => {
    expect([personIn({ people }, '3')?.employee.name, personIn({ people }, '9'), personIn(null, '1')]).toEqual(['Devi Nair', undefined, undefined]);
    expect([nobodyText('2027-01', true).title, nobodyText('2027-01', false).title]).toEqual(['Nobody is in your own run of January 2027', 'Nobody works here in January 2027']);
  });
});

it('a run beside the monthly ones shows only a month that it pays', () => {
  const months = ['2026-11', '2026-12'];
  expect([monthToShow(months, '2026-11', '2026-12'), monthToShow(months, undefined, '2026-12'), monthToShow(months, '2026-10', '2027-01'), monthToShow([], '2026-12', '2026-12')]).toEqual(['2026-11', '2026-12', '2026-12', null]);
});

describe('what stands on the page of a person', () => {
  const bonus = typedInput('b', 'EARNING', { component: { id: 'c', name: 'Bonus' }, amount: '500.00' });
  const freeDay = typedInput('f', 'FREE_DAYS', { number: '1' });
  const out = typedInput('o', 'LEAVE_OUT');
  const ids = (person: InputPerson, mayType = true) => listedInputs(person, mayType).map(({ id }) => id);

  it('lists money, and every number that has no field', () => {
    const person = inputPerson('1', 'Asha Rao', { inputs: [bonus, freeDay, out] });
    expect([ids(person), ids({ ...person, closed }), ids(person, false)]).toEqual([['b'], ['b', 'f'], ['b', 'f']]);
  });

  it('asks to take out numbers once the days come from attendance, and not while nobody knows', () => {
    const person = inputPerson('1', 'Asha Rao', { takes: [], closed, inputs: [typedInput('h', 'HOURS', { number: '64' })] });
    expect([hasGoneNumbers(person), hasGoneNumbers({ ...person, closed: { ...closed, openDays: 31 } }), hasGoneNumbers({ ...person, closed: null }), hasGoneNumbers({ ...person, closed: { ...closed, openDays: 31 }, inputs: [freeDay] })]).toEqual([true, false, false, true]);
  });

  it('says how the month stands', () => {
    const run = { type: 'MONTHLY', isOwn: false, isClosed: false } as const;
    const titles = (more: Partial<InputPerson>, may: 'ALL' | 'NUMBERS' | 'NOTHING' = 'ALL') => personNotices(inputPerson('1', 'Asha Rao', more), '2027-01', run, { may, hasTyped: true }).map(({ title }) => title);
    expect([titles({}), titles({ employedDays: 0, state: 'NOT_PAID' }), titles({ state: 'APPROVED', collectOutside: '600.00' }, 'NUMBERS'), titles({ state: 'NOT_PAID' })]).toEqual([
      [], ['Asha Rao is not in the payroll of January 2027'], ['January 2027 is approved for Asha Rao.', '₹600 too much was paid.'], ['January 2027 is not paid yet for Asha Rao.'],
    ]);
  });

  it('says why nothing can be typed, and nothing to whoever only reads', () => {
    const now = { isClosed: false, readOnly: false, canManage: true };
    expect([whyNotType({ state: 'IN_REVIEW' }, now), whyNotType({}, { ...now, isClosed: true }), whyNotType({ state: 'OPEN' }, now), whyNotType({ state: 'OPEN' }, { ...now, readOnly: true }), whyNotType({ state: 'OPEN' }, { ...now, canManage: false })]).toEqual([
      'The run with this month is in review, so nothing can be typed for it now.', 'The run is no longer a draft, so nothing can be typed for it.', 'The Owner types this.', 'Your workspace is read-only, so nothing can be typed here.', null,
    ]);
  });
});
