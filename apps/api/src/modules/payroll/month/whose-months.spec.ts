import { parseDay } from '../pay-lines';
import { payMonth } from '../month-pay';
import { monthStart, monthText } from '../pay-months';
import { awayDays, awayIn, goesWith, type HeldMonth, type LookedBack, monthsOf, nextRunAfter } from './whose-months';

const person = (more: Partial<LookedBack> = {}): LookedBack => ({
  joiningDate: parseDay('2024-03-04'), exitDate: null, status: 'ACTIVE', isActive: true, notPaidFrom: null, held: [], ownersDrafts: [], addedIn: null,
  whose: { isHidden: false, taken: undefined, isLastWay: false }, ...more,
});
const HIDDEN = { whose: { isHidden: true, taken: undefined, isLastWay: false } };
const held = (month: string, ownerOnly = false): HeldMonth => ({ month: monthStart(month), runId: `${month} ${ownerOnly}`, ownerOnly });
const finished = (month: string, ownerOnly = false) => ({ id: `${month} ${ownerOnly}`, month: monthStart(month), ownerOnly });
const january = payMonth(2027, 1);
const months = (who: LookedBack, runs: ReturnType<typeof finished>[], ownerOnly = false, run = january) => {
  const { old, notPaid, isOwn } = monthsOf(who, { firstMonth: monthStart('2026-11'), finishedRuns: runs }, { id: null, month: run, ownerOnly });
  return { old: old.map(({ month }) => monthText(month)), notPaid: notPaid.map(monthText), isOwn };
};

it('a month that is held goes with the run of whoever has the person now, and one of the Owner\'s stays with the Owner', () => {
  const goes = (ofOwner: boolean, isHidden: boolean) => [false, true].map((ownerOnly) => goesWith({ ownerOnly: ofOwner }, isHidden, { ownerOnly }));
  expect({ hr: goes(false, false), hrThenHidden: goes(false, true), own: goes(true, true), ownThenShown: goes(true, false) })
    .toEqual({ hr: [true, false], hrThenHidden: [false, true], own: [false, true], ownThenShown: [false, true] });
});

describe('which months a run settles', () => {
  const both = [finished('2026-11'), finished('2026-12')];

  it('those that are held, and those whose run is finished without the person', () => {
    expect(months(person({ held: [held('2026-11')] }), both)).toEqual({ old: ['2026-11'], notPaid: ['2026-12'], isOwn: true });
    // The run of December is still a draft, so that one pays it.
    expect(months(person({ held: [held('2026-11')] }), both.slice(0, 1))).toEqual({ old: ['2026-11'], notPaid: [], isOwn: true });
    // Paid by a run that was sent for review after this one, which neither settles it nor pays it.
    expect(months(person({ held: [{ ...held('2026-11'), isLater: true }] }), both)).toEqual({ old: [], notPaid: ['2026-12'], isOwn: true });
  });

  it('none in which the person does not work here, is not paid through payroll, or was not in the staff list yet', () => {
    expect(months(person({ joiningDate: parseDay('2026-12-20') }), both).notPaid).toEqual(['2026-12']);
    expect(months(person({ notPaidFrom: monthStart('2026-12') }), both).notPaid).toEqual(['2026-11']);
    expect(months(person({ joiningDate: null, addedIn: monthStart('2026-12') }), both).notPaid).toEqual(['2026-12']);
  });

  it('for hidden people those of the own runs of the Owner', () => {
    const who = person(HIDDEN);
    expect(months(who, both, true)).toEqual({ old: [], notPaid: [], isOwn: true });
    expect(months(who, [...both, finished('2026-12', true)], true).notPaid).toEqual(['2026-12']);
    expect(months(who, [...both, finished('2026-12', true)])).toEqual({ old: [], notPaid: [], isOwn: false });
  });

  it('somebody who is shown again, and whom the Owner has in no run, is paid by the run of HR', () => {
    expect(months(person(), both).notPaid).toEqual(['2026-11', '2026-12']);
    // A draft of the Owner's that keeps the place is the one that still pays it.
    expect(months(person({ ownersDrafts: [monthStart('2026-12')] }), both).notPaid).toEqual(['2026-11']);
    expect(months(person({ ownersDrafts: [monthStart('2026-12')] }), both, true).notPaid).toEqual([]);
    expect(months(person({ held: [held('2026-12', true)] }), both)).toMatchObject({ old: [], notPaid: ['2026-11'] });
    expect(months(person({ held: [held('2026-12', true)] }), both, true)).toMatchObject({ old: ['2026-12'], notPaid: [], isOwn: false });
  });

  it('twelve months back at the most', () => {
    const runs = ['2026-11', '2026-12'].map((month) => finished(month));
    expect(months(person({ held: [held('2026-11')] }), runs, false, payMonth(2027, 11)).old).toEqual(['2026-11']);
    expect(months(person({ held: [held('2026-11')] }), runs, false, payMonth(2027, 12))).toMatchObject({ old: [], notPaid: ['2026-12'] });
  });
});

it('the next run that looks at somebody is the first one still to come, and not the month that it pays as well', () => {
  const next = (heldMonths: string[], runs: ReturnType<typeof finished>[]) => monthText(nextRunAfter(person(), { finishedRuns: runs }, heldMonths.map(monthStart), monthStart('2026-11')));
  expect(next(['2026-11'], [finished('2026-11')])).toBe('2026-12');
  expect(next(['2026-11', '2026-12'], ['2026-11', '2026-12'].map((month) => finished(month)))).toBe('2027-01');
  // December is finished without the person.
  expect(next(['2026-11'], ['2026-11', '2026-12'].map((month) => finished(month)))).toBe('2027-01');
});

describe('the days about which somebody has to say whether they were worked', () => {
  const texts = (away: ReturnType<typeof awayDays>) => away.map(({ from, to }) => `${from.toISOString().slice(0, 10)} ${to.toISOString().slice(0, 10)}`);

  it('are those after a last working day until it was taken back', () => {
    const back = (day: string, on: string) => texts(awayDays([{ day: parseDay(day), backOn: parseDay(on) }], []));
    expect(back('2026-12-11', '2027-02-01')).toEqual(['2026-12-12 2027-01-31']);
    expect([back('2026-12-11', '2026-12-05'), back('2026-12-11', '2026-12-12')]).toEqual([[], []]);
  });

  it('are the months of a mark that was taken away, up to the month before', () => {
    const marked = (from: string, on: string) => texts(awayDays([], [{ from: monthStart(from), backOn: parseDay(on) }]));
    expect(marked('2026-10', '2027-06-03')).toEqual(['2026-10-01 2027-05-31']);
    expect([marked('2026-10', '2026-10-30'), marked('2027-01', '2026-12-10')]).toEqual([[], []]);
  });

  it('count only while the person works here by the record of now', () => {
    const away = awayDays([{ day: parseDay('2026-12-11'), backOn: parseDay('2027-02-01') }], []);
    const inMonth = (first: string, last: string) => awayIn(away, { first: parseDay(first), last: parseDay(last) })?.days.length ?? null;
    expect([inMonth('2026-12-01', '2026-12-31'), inMonth('2027-01-01', '2027-01-31'), inMonth('2027-02-01', '2027-02-28'), inMonth('2026-12-01', '2026-12-11')]).toEqual([20, 31, null, null]);
  });
});
