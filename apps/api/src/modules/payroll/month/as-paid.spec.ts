import type { HrChange } from '../../employees/hr-history';
import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import { isAsPaid, type SincePaid } from './as-paid';
import type { StoredSlip } from './old-month';

/** Whether a paid month is read again. December 2026 was reviewed on 3 January at noon; November is the first month. */
const REVIEW = new Date('2027-01-03T12:00:00.000Z');
const [BEFORE, LATER] = [new Date('2027-01-01T12:00:00.000Z'), new Date('2027-02-02T12:00:00.000Z')];
const DECEMBER = monthStart('2026-12');
const person = { joiningDate: parseDay('2024-03-04'), exitDate: null, status: 'ACTIVE', isActive: true, notPaidFrom: null } as const;

const slip = (month: string, last: string, { closed = true, reviewedAt = REVIEW }: { closed?: boolean; reviewedAt?: Date | null } = {}) => ({
  month: monthStart(month), holdsMonth: true, run: { id: month, ownerOnly: false, reviewedAt, approvedAt: null }, statutory: [],
  lines: [{ kind: 'BASIC', month: null, detail: { of: 'MONTH', employed: { from: `${month}-01`, to: last }, ...(closed && { closed: { divisor: 31 } }) } }],
}) as unknown as StoredSlip;
const NOVEMBER_SLIP = slip('2026-11', '2026-11-30', { reviewedAt: BEFORE });
const line = { componentId: 'basic', effectiveFrom: parseDay('2026-01-01'), createdAt: BEFORE, endedOn: null, endedAt: null, voidedAt: null };
const NOTHING: SincePaid = {
  slips: [NOVEMBER_SLIP, slip('2026-12', '2026-12-31')], booked: [], entries: [line], partChanges: [], typed: [], takenOut: [], dayChanges: [], locks: [], ahead: [], paidLater: [], history: [],
  usual: [{ validFrom: parseDay('2026-01-01') }],
};
const asPaid = (more: Partial<SincePaid>, who: Partial<Parameters<typeof isAsPaid>[0]> = {}) => isAsPaid({ ...person, ...who }, { ...NOTHING, ...more }, DECEMBER, monthStart('2026-11'));
const history = (action: string, changes: HrChange[], createdAt = LATER) => ({ history: [{ action, changes, createdAt }] });
const arrears = { ...slip('2027-01', '2027-01-31'), lines: [{ kind: 'ARREARS', month: DECEMBER, detail: null }] } as unknown as StoredSlip;

it('a paid month without any change stays as it was paid', () => expect(asPaid({})).toBe(true));

it.each<[string, Partial<SincePaid>]>([
  ['a changed day', { dayChanges: [{ date: parseDay('2026-12-10'), enteredAt: LATER, takenBackAt: null }] }],
  ['a change that was taken back', { dayChanges: [{ date: parseDay('2026-12-10'), enteredAt: BEFORE, takenBackAt: LATER }] }],
  ['a changed day of the week before', { dayChanges: [{ date: parseDay('2026-11-30'), enteredAt: LATER, takenBackAt: null }] }],
  ['a month that was opened', { locks: [{ month: DECEMBER, lockedAt: BEFORE, reopenedAt: LATER }] }],
  ['a month that was closed again', { locks: [{ month: DECEMBER, lockedAt: LATER, reopenedAt: null }] }],
  ['the month before that was closed again', { locks: [{ month: monthStart('2026-11'), lockedAt: LATER, reopenedAt: null }] }],
  ['new pay for a day of it', { entries: [line, { ...line, effectiveFrom: parseDay('2026-12-20'), createdAt: LATER }] }],
  ['pay that was taken out', { entries: [{ ...line, voidedAt: LATER }] }],
  ['pay that ended within it', { entries: [{ ...line, endedOn: parseDay('2026-12-20'), endedAt: LATER }] }],
  ['a pay part that counts in another way', { partChanges: [{ componentId: 'basic', changes: [{ field: 'percentOf', from: null, to: 'BASIC' }], createdAt: LATER }] }],
  ['hours that were typed', { typed: [{ kind: 'HOURS', month: DECEMBER, enteredAt: LATER }] }],
  ['hours that were taken out', { takenOut: [{ month: DECEMBER, takenOutAt: LATER }] }],
  ['arrears that a run has paid', { slips: [...NOTHING.slips, arrears] }],
  ['pay that a run has found to be too much', { booked: [DECEMBER] }],
  ['a day off that another payslip paid later', { ahead: [{ days: ['2026-11-29'], runId: 'other', reviewedAt: LATER }] }],
  ['a day off that it paid, and the month after too', { ahead: [{ days: ['2026-12-27'], runId: '2026-12', reviewedAt: REVIEW }], paidLater: ['2026-12-27'] }],
  ['a month before that nobody was paid for', { slips: [slip('2026-12', '2026-12-31')] }],
  ['a month before that another run paid again', { slips: [slip('2026-11', '2026-11-30', { reviewedAt: LATER }), slip('2026-12', '2026-12-31')] }],
  ['another joining day', history('EMPLOYEE_CHANGED', [{ field: 'joiningDate', from: '2024-03-04', to: '2026-11-20' }])],
  ['another job', history('JOB_CHANGED', [{ field: 'legalGroup', from: null, to: 'MANAGER' }])],
  ['a first usual shift', { ...history('USUAL_SHIFT_SET', [{ field: 'from', from: null, to: '2027-02-01' }]), usual: [{ validFrom: parseDay('2027-02-01') }] }],
  ['a usual shift for a day of it', history('USUAL_SHIFT_SET', [{ field: 'from', from: null, to: '2026-12-15' }])],
  ['a change that waited for the review', { dayChanges: [{ date: parseDay('2026-12-10'), enteredAt: new Date(REVIEW.getTime() - 60_000), takenBackAt: null }] }],
  ['a payslip without a review', { slips: [NOVEMBER_SLIP, slip('2026-12', '2026-12-31', { reviewedAt: null })] }],
])('%s: it is worked out again', (_, more) => expect(asPaid(more)).toBe(false));

it.each<[string, Partial<SincePaid>]>([
  ['what was there at the review', { dayChanges: [{ date: parseDay('2026-12-10'), enteredAt: BEFORE, takenBackAt: null }], locks: [{ month: DECEMBER, lockedAt: BEFORE, reopenedAt: null }] }],
  ['a day of a later month', { dayChanges: [{ date: parseDay('2027-01-04'), enteredAt: LATER, takenBackAt: null }], locks: [{ month: monthStart('2027-01'), lockedAt: LATER, reopenedAt: null }] }],
  ['a raise from a later day on', { entries: [{ ...line, endedOn: parseDay('2027-01-31'), endedAt: LATER }, { ...line, effectiveFrom: parseDay('2027-02-01'), createdAt: LATER }] }],
  ['a part that the person does not have', { partChanges: [{ componentId: 'other', changes: [{ field: 'percentOf', from: null, to: 'BASIC' }], createdAt: LATER }] }],
  ['another name of a part', { partChanges: [{ componentId: 'basic', changes: [{ field: 'name', from: 'Basic', to: 'Basic pay' }], createdAt: LATER }] }],
  ['a phone number', history('EMPLOYEE_CHANGED', [{ field: 'phone', from: null, to: '1' }])],
  ['a usual shift from a later day on', history('USUAL_SHIFT_SET', [{ field: 'from', from: null, to: '2027-02-01' }])],
  ['a day off that its own payslip paid', { ahead: [{ days: ['2026-12-27'], runId: '2026-12', reviewedAt: REVIEW }] }],
])('%s: it stays as it was paid', (_, more) => expect(asPaid(more)).toBe(true));

it('is worked out again when the record gives other days of work than the payslip', () => expect(asPaid({}, { exitDate: parseDay('2026-12-20') })).toBe(false));

it.each([
  ['somebody who leaves with its last day', { exitDate: parseDay('2026-12-31') }],
  ['somebody who had left before it, as it is known now', { exitDate: parseDay('2026-11-20') }],
  ['somebody who is not paid through payroll after it', { notPaidFrom: monthStart('2027-01') }],
])('is worked out again for %s', (_, who) => expect(asPaid({}, who)).toBe(false));

it('is not asked for where its days were typed', () => expect(asPaid({ slips: [NOVEMBER_SLIP, slip('2026-12', '2026-12-31', { closed: false })] })).toBe(false));
